import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type {
  DnsCheckResult,
  HttpCheckResult,
  RedirectHop,
  SecurityHeadersResult,
  TlsCheckResult,
} from '../../shared/types.ts';

const MAX_REDIRECT_HOPS = 5;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB passive inspection cap

export interface ValidatedUrlTarget {
  valid: boolean;
  reason?: string;
  normalizedUrl?: string;
  parsed?: URL;
  resolvedIps?: Array<{ address: string; family: 4 | 6 }>;
}

/**
 * Extracts http:// or https:// URLs from natural language chat input.
 */
export function extractUrlsFromMessage(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'`()\[\]{}]+/gi) ?? [];
  const cleaned = matches
    .map((raw) => raw.replace(/[.,;:!?]+$/, ''))
    .filter((u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    });
  return Array.from(new Set(cleaned));
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return nums;
}

/**
 * Returns true if an IPv4 or IPv6 address belongs to loopback, private RFC1918,
 * link-local / cloud metadata, CGNAT, multicast, unspecified, or IPv4-mapped private ranges.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (net.isIPv4(tail)) {
      return isPrivateOrReservedIp(tail);
    }
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIp(v4);
      }
    }
    return true;
  }

  if (net.isIPv4(ip)) {
    const p = parseIpv4(ip);
    if (!p) return true;
    const [a, b, c] = p;
    if (a === 0) return true; // 0.0.0.0/8 "this network"
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol / TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local fc00::/7
    if (
      ip.startsWith('fe8') ||
      ip.startsWith('fe9') ||
      ip.startsWith('fea') ||
      ip.startsWith('feb')
    ) {
      return true; // Link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // Multicast ff00::/8
    if (ip.startsWith('::') && ip !== '::') return true; // IPv4-compatible / deprecated
    if (ip.startsWith('2001:db8:')) return true; // Documentation
    if (ip.startsWith('100:')) return true; // Discard prefix
    return false;
  }

  return true;
}

const BLOCKED_HOSTNAME_EXACT = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.lan',
  '.intranet',
];

export function validateUrlSyntaxAndHost(rawUrl: string): {
  valid: boolean;
  reason?: string;
  parsed?: URL;
  normalizedUrl?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Website URL is required.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, reason: 'Website URL exceeds maximum allowed length (2048 characters).' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL syntax. Provide a full http:// or https:// website URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Protocol "${parsed.protocol}" is blocked. Only http:// and https:// URLs are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'URLs containing embedded credentials are blocked for security.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    return { valid: false, reason: 'URL hostname is missing.' };
  }

  if (BLOCKED_HOSTNAME_EXACT.has(host) || BLOCKED_HOSTNAME_SUFFIXES.some((s) => host.endsWith(s))) {
    return {
      valid: false,
      reason: `Hostname "${host}" is blocked because internal, loopback, and metadata targets are restricted.`,
    };
  }

  // Strip IPv6 brackets for net.isIP check
  const bareHost = host.replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost)) {
    if (isPrivateOrReservedIp(bareHost)) {
      return {
        valid: false,
        reason: `IP address "${bareHost}" is blocked because private, loopback, and link-local ranges are restricted.`,
      };
    }
  } else if (!host.includes('.')) {
    return {
      valid: false,
      reason: `Single-label hostname "${host}" is blocked. Provide a fully qualified public domain name.`,
    };
  }

  return { valid: true, parsed, normalizedUrl: parsed.toString() };
}

/**
 * Full SSRF-safe validation + DNS lookup. Rejects if ANY resolved address is private/loopback/reserved.
 */
export async function validateAndResolveTargetUrl(
  rawUrl: string,
  options?: { allowPrivateForTest?: boolean }
): Promise<{
  validation: ValidatedUrlTarget;
  dnsResult: DnsCheckResult;
}> {
  const startMs = Date.now();
  const syntax = validateUrlSyntaxAndHost(rawUrl);

  if (!syntax.valid && !options?.allowPrivateForTest) {
    return {
      validation: { valid: false, reason: syntax.reason },
      dnsResult: {
        status: 'BLOCKED',
        hostname: '',
        ipv4: [],
        ipv6: [],
        cnames: [],
        resolutionTimeMs: Date.now() - startMs,
        error: syntax.reason ?? 'URL blocked by security policy.',
      },
    };
  }

  let parsed: URL;
  try {
    parsed = syntax.parsed ?? new URL(rawUrl.trim());
  } catch {
    return {
      validation: { valid: false, reason: 'Invalid URL syntax.' },
      dnsResult: {
        status: 'FAILED',
        hostname: '',
        ipv4: [],
        ipv6: [],
        cnames: [],
        resolutionTimeMs: Date.now() - startMs,
        error: 'Invalid URL syntax.',
      },
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const reason = `Protocol "${parsed.protocol}" is blocked.`;
    return {
      validation: { valid: false, reason },
      dnsResult: {
        status: 'BLOCKED',
        hostname: parsed.hostname,
        ipv4: [],
        ipv6: [],
        cnames: [],
        resolutionTimeMs: Date.now() - startMs,
        error: reason,
      },
    };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  const isIpLiteral = net.isIP(hostname) !== 0;

  if (isIpLiteral) {
    if (!options?.allowPrivateForTest && isPrivateOrReservedIp(hostname)) {
      const reason = `IP address "${hostname}" is blocked (private/loopback/metadata range).`;
      return {
        validation: { valid: false, reason },
        dnsResult: {
          status: 'BLOCKED',
          hostname,
          ipv4: [],
          ipv6: [],
          cnames: [],
          resolutionTimeMs: Date.now() - startMs,
          error: reason,
        },
      };
    }
    const family: 4 | 6 = net.isIPv6(hostname) ? 6 : 4;
    return {
      validation: {
        valid: true,
        normalizedUrl: parsed.toString(),
        parsed,
        resolvedIps: [{ address: hostname, family }],
      },
      dnsResult: {
        status: 'RESOLVED',
        hostname,
        ipv4: family === 4 ? [hostname] : [],
        ipv6: family === 6 ? [hostname] : [],
        cnames: [],
        resolutionTimeMs: Date.now() - startMs,
        error: null,
      },
    };
  }

  try {
    const lookedUp = await dns.lookup(hostname, { all: true, verbatim: true });
    const cnames = await dns.resolveCname(hostname).catch(() => [] as string[]);
    const ipv4 = lookedUp.filter((r) => r.family === 4).map((r) => r.address);
    const ipv6 = lookedUp.filter((r) => r.family === 6).map((r) => r.address);
    const resolutionTimeMs = Date.now() - startMs;

    if (lookedUp.length === 0) {
      return {
        validation: { valid: false, reason: `DNS lookup returned no IP addresses for "${hostname}".` },
        dnsResult: {
          status: 'FAILED',
          hostname,
          ipv4: [],
          ipv6: [],
          cnames,
          resolutionTimeMs,
          error: `No DNS A/AAAA records found for ${hostname}.`,
        },
      };
    }

    if (!options?.allowPrivateForTest) {
      for (const addr of lookedUp) {
        if (isPrivateOrReservedIp(addr.address)) {
          const reason = `Target hostname "${hostname}" resolved to restricted address ${addr.address}.`;
          return {
            validation: { valid: false, reason },
            dnsResult: {
              status: 'BLOCKED',
              hostname,
              ipv4,
              ipv6,
              cnames,
              resolutionTimeMs,
              error: reason,
            },
          };
        }
      }
    }

    return {
      validation: {
        valid: true,
        normalizedUrl: parsed.toString(),
        parsed,
        resolvedIps: lookedUp.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 })),
      },
      dnsResult: {
        status: 'RESOLVED',
        hostname,
        ipv4: Array.from(new Set(ipv4)),
        ipv6: Array.from(new Set(ipv6)),
        cnames,
        resolutionTimeMs,
        error: null,
      },
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code ?? 'DNS_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    return {
      validation: {
        valid: false,
        reason: `DNS resolution failed for "${hostname}" (${code}): ${message}`,
        parsed,
        normalizedUrl: parsed.toString(),
      },
      dnsResult: {
        status: 'FAILED',
        hostname,
        ipv4: [],
        ipv6: [],
        cnames: [],
        resolutionTimeMs: Date.now() - startMs,
        error: `${code}: ${message}`,
      },
    };
  }
}

/**
 * Inspects live SSL/TLS certificate details using a pinned resolved IP address.
 */
export async function inspectTlsCertificate(
  hostname: string,
  port: number,
  pinnedIp: string,
  timeoutMs = 7000
): Promise<TlsCheckResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: TlsCheckResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const socket = tls.connect({
      host: pinnedIp,
      port,
      servername: net.isIP(hostname) ? undefined : hostname,
      rejectUnauthorized: false,
      timeout: timeoutMs,
    });

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      finish({
        status: 'ERROR',
        protocol: null,
        cipher: null,
        authorized: false,
        authorizationError: 'TLS handshake timed out',
        subject: null,
        issuer: null,
        validFrom: null,
        validTo: null,
        daysRemaining: null,
        error: `TLS handshake timed out after ${timeoutMs}ms`,
      });
    });

    socket.once('secureConnect', () => {
      try {
        const cert = socket.getPeerCertificate(false);
        const protocol = socket.getProtocol() ?? null;
        const cipher = socket.getCipher()?.name ?? null;
        const authorized = socket.authorized;
        const authError = socket.authorizationError ? String(socket.authorizationError) : null;

        const validFrom = cert?.valid_from ? new Date(cert.valid_from).toISOString() : null;
        const validTo = cert?.valid_to ? new Date(cert.valid_to).toISOString() : null;
        const daysRemaining = validTo
          ? Math.floor((new Date(validTo).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
          : null;

        let status: TlsCheckResult['status'] = 'VALID';
        if (daysRemaining !== null && daysRemaining < 0) {
          status = 'EXPIRED';
        } else if (!authorized) {
          status = 'INVALID';
        } else if (daysRemaining !== null && daysRemaining <= 14) {
          status = 'EXPIRING_SOON';
        }

        const subjectStr = cert?.subject?.CN
          ? Array.isArray(cert.subject.CN)
            ? cert.subject.CN.join(', ')
            : cert.subject.CN
          : null;
        const issuerStr = cert?.issuer?.O || cert?.issuer?.CN
          ? String(cert.issuer.O ?? cert.issuer.CN)
          : null;

        socket.end();
        finish({
          status,
          protocol,
          cipher,
          authorized,
          authorizationError: authError,
          subject: subjectStr,
          issuer: issuerStr,
          validFrom,
          validTo,
          daysRemaining,
          error: !authorized ? authError : null,
        });
      } catch (err) {
        socket.destroy();
        finish({
          status: 'ERROR',
          protocol: null,
          cipher: null,
          authorized: false,
          authorizationError: null,
          subject: null,
          issuer: null,
          validFrom: null,
          validTo: null,
          daysRemaining: null,
          error: err instanceof Error ? err.message : 'Unable to inspect TLS certificate.',
        });
      }
    });

    socket.once('error', (err) => {
      socket.destroy();
      finish({
        status: 'ERROR',
        protocol: null,
        cipher: null,
        authorized: false,
        authorizationError: err.message,
        subject: null,
        issuer: null,
        validFrom: null,
        validTo: null,
        daysRemaining: null,
        error: err.message,
      });
    });
  });
}

function executeSinglePinnedHttpRequest(options: {
  url: URL;
  pinnedIp: string;
  pinnedFamily: 4 | 6;
  timeoutMs: number;
  maxBodyBytes: number;
}): Promise<{
  statusCode: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  contentLengthBytes: number;
  truncated: boolean;
  latencyMs: number;
}> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const isHttps = options.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const defaultPort = isHttps ? 443 : 80;
    const port = options.url.port ? Number(options.url.port) : defaultPort;

    const req = transport.request(
      {
        protocol: options.url.protocol,
        hostname: options.url.hostname,
        port,
        path: `${options.url.pathname || '/'}${options.url.search || ''}`,
        method: 'GET',
        headers: {
          Host: options.url.host,
          'User-Agent': 'ProjectSentinel-URLAnalyzer/1.0 (Passive Safety Check)',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          'Accept-Encoding': 'identity',
          Connection: 'close',
        },
        timeout: options.timeoutMs,
        // Pin DNS resolution directly to the pre-validated IP to defend against DNS rebinding
        lookup: (_hostname, lookupOpts, cb) => {
          if (lookupOpts && typeof lookupOpts === 'object' && lookupOpts.all) {
            cb(null, [{ address: options.pinnedIp, family: options.pinnedFamily }]);
            return;
          }
          cb(null, options.pinnedIp, options.pinnedFamily);
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let truncated = false;

        res.on('data', (chunk: Buffer) => {
          if (totalBytes >= options.maxBodyBytes) {
            truncated = true;
            return;
          }
          const remaining = options.maxBodyBytes - totalBytes;
          if (chunk.length > remaining) {
            chunks.push(chunk.subarray(0, remaining));
            totalBytes += remaining;
            truncated = true;
          } else {
            chunks.push(chunk);
            totalBytes += chunk.length;
          }
        });

        res.on('end', () => {
          const flatHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') flatHeaders[k.toLowerCase()] = v;
            else if (Array.isArray(v)) flatHeaders[k.toLowerCase()] = v.join(', ');
          }
          resolve({
            statusCode: res.statusCode ?? 0,
            statusText: res.statusMessage ?? '',
            headers: flatHeaders,
            body: Buffer.concat(chunks).toString('utf-8'),
            contentLengthBytes: totalBytes,
            truncated,
            latencyMs: Date.now() - start,
          });
        });

        res.on('error', (err) => reject(err));
      }
    );

    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error(`ETIMEDOUT: Request timed out after ${options.timeoutMs}ms`));
    });

    req.on('error', (err) => reject(err));
    req.end();
  });
}

export function evaluateSecurityHeaders(
  headers: Record<string, string>,
  isHttps: boolean
): SecurityHeadersResult {
  const present: string[] = [];
  const missing: string[] = [];
  const warnings: string[] = [];

  const checkHeader = (key: string, label: string, requiredOnHttpsOnly = false) => {
    if (headers[key]) {
      present.push(label);
    } else if (!requiredOnHttpsOnly || isHttps) {
      missing.push(label);
    }
  };

  checkHeader('strict-transport-security', 'Strict-Transport-Security (HSTS)', true);
  checkHeader('content-security-policy', 'Content-Security-Policy (CSP)');
  checkHeader('x-content-type-options', 'X-Content-Type-Options');
  checkHeader('x-frame-options', 'X-Frame-Options');
  checkHeader('referrer-policy', 'Referrer-Policy');
  checkHeader('permissions-policy', 'Permissions-Policy');

  if (!isHttps) {
    warnings.push('Site served over unencrypted HTTP without HTTPS redirect.');
  }
  if (headers['x-powered-by']) {
    warnings.push(`Exposes server stack header X-Powered-By: ${headers['x-powered-by'].slice(0, 60)}`);
  }
  if (headers['content-security-policy']?.includes("'unsafe-inline'") && headers['content-security-policy']?.includes("'unsafe-eval'")) {
    warnings.push("CSP permits both 'unsafe-inline' and 'unsafe-eval'.");
  }

  return {
    present,
    missing,
    warnings,
    serverHeader: headers['server'] ?? null,
    xPoweredBy: headers['x-powered-by'] ?? null,
    contentType: headers['content-type'] ?? null,
  };
}

/**
 * Performs a real SSRF-safe passive HTTP/HTTPS probe with manual redirect validation,
 * DNS-rebinding IP pinning, bounded response size, and TLS certificate inspection.
 */
export async function probeWebsiteSafely(
  rawUrl: string,
  options?: {
    timeoutMs?: number;
    maxRedirects?: number;
    maxBodyBytes?: number;
    allowPrivateForTest?: boolean;
  }
): Promise<{
  blocked: boolean;
  blockReason: string | null;
  normalizedUrl: string;
  dns: DnsCheckResult;
  tls: TlsCheckResult;
  http: HttpCheckResult;
  securityHeaders: SecurityHeadersResult;
  responseBody: string;
  responseHeaders: Record<string, string>;
}> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECT_HOPS;
  const maxBodyBytes = options?.maxBodyBytes ?? MAX_BODY_BYTES;

  const initial = await validateAndResolveTargetUrl(rawUrl, {
    allowPrivateForTest: options?.allowPrivateForTest,
  });

  if (initial.dnsResult.status === 'BLOCKED') {
    return {
      blocked: true,
      blockReason: initial.validation.reason ?? 'Target URL blocked by SSRF security policy.',
      normalizedUrl: rawUrl.trim(),
      dns: initial.dnsResult,
      tls: {
        status: 'NOT_APPLICABLE',
        protocol: null,
        cipher: null,
        authorized: false,
        authorizationError: null,
        subject: null,
        issuer: null,
        validFrom: null,
        validTo: null,
        daysRemaining: null,
        error: null,
      },
      http: {
        reachable: false,
        statusCode: null,
        statusText: null,
        finalUrl: rawUrl.trim(),
        responseTimeMs: 0,
        contentType: null,
        contentLengthBytes: 0,
        truncated: false,
        redirectChain: [],
        redirectLoopDetected: false,
        errorCode: 'SSRF_BLOCKED',
        errorMessage: initial.validation.reason ?? 'Target URL blocked by SSRF security policy.',
      },
      securityHeaders: {
        present: [],
        missing: [],
        warnings: [],
        serverHeader: null,
        xPoweredBy: null,
        contentType: null,
      },
      responseBody: '',
      responseHeaders: {},
    };
  }

  if (!initial.validation.valid || !initial.validation.parsed || !initial.validation.resolvedIps?.length) {
    return {
      blocked: false,
      blockReason: null,
      normalizedUrl: initial.validation.normalizedUrl ?? rawUrl.trim(),
      dns: initial.dnsResult,
      tls: {
        status: 'NOT_APPLICABLE',
        protocol: null,
        cipher: null,
        authorized: false,
        authorizationError: null,
        subject: null,
        issuer: null,
        validFrom: null,
        validTo: null,
        daysRemaining: null,
        error: 'Skipped because DNS resolution failed.',
      },
      http: {
        reachable: false,
        statusCode: null,
        statusText: null,
        finalUrl: initial.validation.normalizedUrl ?? rawUrl.trim(),
        responseTimeMs: initial.dnsResult.resolutionTimeMs,
        contentType: null,
        contentLengthBytes: 0,
        truncated: false,
        redirectChain: [],
        redirectLoopDetected: false,
        errorCode: 'DNS_FAILED',
        errorMessage: initial.dnsResult.error ?? initial.validation.reason ?? 'DNS resolution failed.',
      },
      securityHeaders: {
        present: [],
        missing: [],
        warnings: [],
        serverHeader: null,
        xPoweredBy: null,
        contentType: null,
      },
      responseBody: '',
      responseHeaders: {},
    };
  }

  let currentUrl = initial.validation.parsed;
  let currentIp = initial.validation.resolvedIps[0];
  const redirectChain: RedirectHop[] = [];
  const visitedUrls = new Set<string>([currentUrl.toString()]);
  let totalLatencyMs = 0;

  let finalStatusCode: number | null = null;
  let finalStatusText: string | null = null;
  let finalHeaders: Record<string, string> = {};
  let finalBody = '';
  let finalBytes = 0;
  let finalTruncated = false;
  let httpErrorCode: string | null = null;
  let httpErrorMessage: string | null = null;
  let redirectLoopDetected = false;
  let blockedMidRedirect = false;
  let blockReason: string | null = null;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    try {
      const resp = await executeSinglePinnedHttpRequest({
        url: currentUrl,
        pinnedIp: currentIp.address,
        pinnedFamily: currentIp.family,
        timeoutMs,
        maxBodyBytes,
      });

      totalLatencyMs += resp.latencyMs;
      finalStatusCode = resp.statusCode;
      finalStatusText = resp.statusText;
      finalHeaders = resp.headers;
      finalBody = resp.body;
      finalBytes = resp.contentLengthBytes;
      finalTruncated = resp.truncated;

      const isRedirect =
        resp.statusCode >= 300 &&
        resp.statusCode < 400 &&
        typeof resp.headers['location'] === 'string' &&
        resp.headers['location'].trim().length > 0;

      if (!isRedirect) {
        break;
      }

      const rawLocation = resp.headers['location'].trim();
      let nextUrl: URL;
      try {
        nextUrl = new URL(rawLocation, currentUrl);
      } catch {
        httpErrorCode = 'INVALID_REDIRECT';
        httpErrorMessage = `Server returned an invalid redirect Location header: "${rawLocation.slice(0, 120)}".`;
        break;
      }

      redirectChain.push({
        fromUrl: currentUrl.toString(),
        toUrl: nextUrl.toString(),
        statusCode: resp.statusCode,
        latencyMs: resp.latencyMs,
      });

      if (visitedUrls.has(nextUrl.toString())) {
        redirectLoopDetected = true;
        httpErrorCode = 'REDIRECT_LOOP';
        httpErrorMessage = `Redirect loop detected while following redirect to ${nextUrl.toString()}.`;
        break;
      }

      if (hop === maxRedirects) {
        httpErrorCode = 'TOO_MANY_REDIRECTS';
        httpErrorMessage = `Exceeded maximum redirect depth (${maxRedirects} hops).`;
        break;
      }

      // Re-validate every redirect hop against SSRF rules!
      const hopCheck = await validateAndResolveTargetUrl(nextUrl.toString(), {
        allowPrivateForTest: options?.allowPrivateForTest,
      });

      if (hopCheck.dnsResult.status === 'BLOCKED') {
        blockedMidRedirect = true;
        blockReason = `Redirect target "${nextUrl.toString()}" blocked: ${hopCheck.validation.reason}`;
        httpErrorCode = 'SSRF_REDIRECT_BLOCKED';
        httpErrorMessage = blockReason;
        break;
      }

      if (!hopCheck.validation.valid || !hopCheck.validation.resolvedIps?.length) {
        httpErrorCode = 'REDIRECT_DNS_FAILED';
        httpErrorMessage = hopCheck.validation.reason ?? `Unable to resolve redirect target ${nextUrl.hostname}.`;
        break;
      }

      visitedUrls.add(nextUrl.toString());
      currentUrl = hopCheck.validation.parsed!;
      currentIp = hopCheck.validation.resolvedIps[0];
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      const msg = err instanceof Error ? err.message : String(err);
      httpErrorCode = e?.code || (msg.includes('ETIMEDOUT') ? 'ETIMEDOUT' : 'NETWORK_ERROR');
      httpErrorMessage = msg;
      break;
    }
  }

  // Inspect TLS on the final HTTPS target (or initial HTTPS target if request failed early)
  let tlsResult: TlsCheckResult;
  if (currentUrl.protocol === 'https:' && !blockedMidRedirect) {
    const port = currentUrl.port ? Number(currentUrl.port) : 443;
    tlsResult = await inspectTlsCertificate(currentUrl.hostname, port, currentIp.address, Math.min(timeoutMs, 7000));
  } else {
    tlsResult = {
      status: 'NOT_APPLICABLE',
      protocol: null,
      cipher: null,
      authorized: false,
      authorizationError: null,
      subject: null,
      issuer: null,
      validFrom: null,
      validTo: null,
      daysRemaining: null,
      error: currentUrl.protocol === 'http:' ? 'Target uses plain HTTP without TLS.' : null,
    };
  }

  const securityHeaders = evaluateSecurityHeaders(finalHeaders, currentUrl.protocol === 'https:');

  return {
    blocked: blockedMidRedirect,
    blockReason,
    normalizedUrl: initial.validation.normalizedUrl ?? rawUrl.trim(),
    dns: initial.dnsResult,
    tls: tlsResult,
    http: {
      reachable: finalStatusCode !== null && !blockedMidRedirect && !redirectLoopDetected,
      statusCode: finalStatusCode,
      statusText: finalStatusText,
      finalUrl: currentUrl.toString(),
      responseTimeMs: totalLatencyMs,
      contentType: finalHeaders['content-type'] ?? null,
      contentLengthBytes: finalBytes,
      truncated: finalTruncated,
      redirectChain,
      redirectLoopDetected,
      errorCode: httpErrorCode,
      errorMessage: httpErrorMessage,
    },
    securityHeaders,
    responseBody: finalBody,
    responseHeaders: finalHeaders,
  };
}
