import crypto from 'node:crypto';
import type {
  AuthorizedRecoveryOperation,
  AuthorizedWebsiteConfig,
  CrashDetectionReport,
  CrashFailureClassification,
  DnsCheckResult,
  HttpCheckResult,
  Incident,
  MalwareDetectionReport,
  MalwareFinding,
  SecurityHeadersResult,
  Severity,
  SpamDetectionReport,
  SpamFinding,
  ThreatProviderStatus,
  TlsCheckResult,
} from '../../shared/types.ts';

// ---------------------------------------------------------------------------
// 1. WEBSITE CRASH DETECTION AGENT (Pure Classification + Evidence Correlation)
// ---------------------------------------------------------------------------

export function classifyWebsiteCrash(params: {
  websiteUrl: string;
  dns: DnsCheckResult;
  tls: TlsCheckResult;
  http: HttpCheckResult;
  responseBody: string;
  correlatedIncidents?: Incident[];
  slowThresholdMs?: number;
}): CrashDetectionReport {
  const { dns, tls, http, responseBody } = params;
  const slowThresholdMs = params.slowThresholdMs ?? 3500;
  const evidence: string[] = [];
  const correlatedIncidentIds = (params.correlatedIncidents ?? []).map((i) => i.id);
  const now = new Date().toISOString();

  if (dns.status === 'FAILED') {
    evidence.push(`DNS resolution failed for ${dns.hostname || params.websiteUrl}: ${dns.error ?? 'ENOTFOUND'}`);
    return {
      isCrashDetected: true,
      isDegraded: true,
      classification: 'COMPLETELY_UNAVAILABLE',
      severity: 'CRITICAL',
      summary: `Website is completely unavailable because DNS resolution failed (${dns.error ?? 'host not found'}).`,
      evidence,
      correlatedIncidentIds,
      httpStatus: null,
      responseTimeMs: dns.resolutionTimeMs,
      autoRepairEligibleCategory: true,
      detectedAt: now,
    };
  }

  if (http.redirectLoopDetected || http.errorCode === 'TOO_MANY_REDIRECTS') {
    evidence.push(http.errorMessage ?? 'Infinite redirect loop or excessive redirect depth detected.');
    evidence.push(`Redirect hops observed: ${http.redirectChain.length}`);
    return {
      isCrashDetected: true,
      isDegraded: true,
      classification: 'REDIRECT_FAILURE',
      severity: 'HIGH',
      summary: `Website failed to load due to redirect loop / misconfigured redirect rules (${http.redirectChain.length} hop(s)).`,
      evidence,
      correlatedIncidentIds,
      httpStatus: http.statusCode,
      responseTimeMs: http.responseTimeMs,
      autoRepairEligibleCategory: true,
      detectedAt: now,
    };
  }

  if (!http.reachable && http.statusCode === null) {
    const code = http.errorCode ?? 'CONNECTION_FAILED';
    evidence.push(`HTTP connection failed (${code}): ${http.errorMessage ?? 'No response from origin server.'}`);

    const isTlsErr =
      tls.status === 'EXPIRED' ||
      tls.status === 'INVALID' ||
      code.startsWith('CERT_') ||
      code.startsWith('ERR_TLS') ||
      (http.errorMessage ?? '').toLowerCase().includes('certificate');

    if (isTlsErr) {
      evidence.push(`TLS status: ${tls.status} (${tls.authorizationError ?? tls.error ?? 'certificate validation error'})`);
      return {
        isCrashDetected: true,
        isDegraded: true,
        classification: 'SSL_TLS_FAILURE',
        severity: 'CRITICAL',
        summary: `HTTPS connection failed due to SSL/TLS certificate error (${tls.authorizationError ?? http.errorMessage ?? code}).`,
        evidence,
        correlatedIncidentIds,
        httpStatus: null,
        responseTimeMs: http.responseTimeMs,
        autoRepairEligibleCategory: true,
        detectedAt: now,
      };
    }

    const isNetworkTimeout = code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'EHOSTUNREACH';
    return {
      isCrashDetected: true,
      isDegraded: true,
      classification: isNetworkTimeout ? 'NETWORK_CONNECTIVITY' : 'COMPLETELY_UNAVAILABLE',
      severity: 'CRITICAL',
      summary: isNetworkTimeout
        ? `Origin server timed out or dropped the connection (${code}).`
        : `Website server refused or failed the connection (${code}); site is completely unavailable.`,
      evidence,
      correlatedIncidentIds,
      httpStatus: null,
      responseTimeMs: http.responseTimeMs,
      autoRepairEligibleCategory: true,
      detectedAt: now,
    };
  }

  const status = http.statusCode ?? 0;
  const bodySnippet = responseBody.slice(0, 12_000);
  const lowerBody = bodySnippet.toLowerCase();

  // Check TLS certificate health even when HTTP responded
  if (tls.status === 'EXPIRED' || tls.status === 'INVALID') {
    evidence.push(`SSL/TLS certificate is ${tls.status}: ${tls.authorizationError ?? tls.error ?? 'untrusted certificate'}`);
  } else if (tls.status === 'EXPIRING_SOON' && tls.daysRemaining !== null) {
    evidence.push(`SSL/TLS certificate expires in ${tls.daysRemaining} day(s) (${tls.validTo}).`);
  }

  // HTTP 5xx server / gateway / backend crashes
  if (status >= 500) {
    evidence.push(`Origin returned HTTP ${status} ${http.statusText ?? ''} in ${http.responseTimeMs}ms.`);
    let classification: CrashFailureClassification = 'BACKEND_UNAVAILABLE';
    if (status === 502 || status === 503 || status === 504) {
      classification = 'BACKEND_UNAVAILABLE';
      evidence.push('HTTP 502/503/504 indicates upstream application service, container, gateway, or database unavailability.');
    } else if (/third[- ]party|upstream api|stripe|twilio|external service/i.test(lowerBody)) {
      classification = 'THIRD_PARTY_API_FAILURE';
      evidence.push('Response body references upstream/third-party API failure.');
    } else {
      classification = 'BACKEND_UNAVAILABLE';
      evidence.push('HTTP 500 indicates an unhandled server/application exception.');
    }

    if (/database|postgres|mysql|mongo|redis|econnrefused|pool exhausted/i.test(lowerBody)) {
      evidence.push('Response error text mentions database/datastore connectivity issues.');
    }

    return {
      isCrashDetected: true,
      isDegraded: true,
      classification,
      severity: 'CRITICAL',
      summary: `Confirmed server/backend crash: website returned HTTP ${status} (${http.statusText || 'Server Error'}).`,
      evidence,
      correlatedIncidentIds,
      httpStatus: status,
      responseTimeMs: http.responseTimeMs,
      autoRepairEligibleCategory: true,
      detectedAt: now,
    };
  }

  // HTTP 4xx client/routing/application errors
  if (status >= 400 && status < 500) {
    evidence.push(`Website returned HTTP ${status} ${http.statusText ?? ''} in ${http.responseTimeMs}ms.`);
    const isRateLimitOrBlocked = status === 429 || status === 403 || status === 401;
    const isPartialCrash = status === 404 || status === 410 || status === 408;

    return {
      isCrashDetected: status === 408,
      isDegraded: true,
      classification: isRateLimitOrBlocked
        ? 'PARTIALLY_UNAVAILABLE'
        : isPartialCrash
          ? 'FRONTEND_ERROR'
          : 'PARTIALLY_UNAVAILABLE',
      severity: status === 408 || status === 429 ? 'HIGH' : 'MEDIUM',
      summary:
        status === 403 || status === 401
          ? `Website returned HTTP ${status} (access restricted or WAF/auth challenge); external diagnostic access is limited.`
          : status === 404
            ? `Target path returned HTTP 404 Not Found (missing route or broken frontend/deployment asset).`
            : `Website returned HTTP ${status} ${http.statusText ?? ''}.`,
      evidence,
      correlatedIncidentIds,
      httpStatus: status,
      responseTimeMs: http.responseTimeMs,
      autoRepairEligibleCategory: status === 408,
      detectedAt: now,
    };
  }

  // HTTP 2xx/3xx but inspect for application crash screens or severe slowness
  const crashSignaturePatterns: Array<{ regex: RegExp; label: string; kind: CrashFailureClassification }> = [
    {
      regex: /application error:\s*a (?:client|server)-side exception has occurred/i,
      label: 'Next.js/React runtime application crash screen detected in HTML',
      kind: 'FRONTEND_ERROR',
    },
    {
      regex: /(?:fatal error|parse error|uncaught exception|traceback \(most recent call last\)|internal server error)/i,
      label: 'Unhandled server exception or stack trace rendered in HTTP 200 response body',
      kind: 'BACKEND_UNAVAILABLE',
    },
    {
      regex: /error establishing a database connection|sqlstate\[|cannot connect to database/i,
      label: 'Database connection failure rendered inside HTTP 200 response body',
      kind: 'BACKEND_UNAVAILABLE',
    },
  ];

  for (const sig of crashSignaturePatterns) {
    if (sig.regex.test(bodySnippet)) {
      evidence.push(`HTTP ${status} returned, but body contains crash signature: ${sig.label}.`);
      return {
        isCrashDetected: true,
        isDegraded: true,
        classification: sig.kind,
        severity: 'HIGH',
        summary: `Soft crash detected despite HTTP ${status}: ${sig.label}.`,
        evidence,
        correlatedIncidentIds,
        httpStatus: status,
        responseTimeMs: http.responseTimeMs,
        autoRepairEligibleCategory: true,
        detectedAt: now,
      };
    }
  }

  if (tls.status === 'EXPIRED' || tls.status === 'INVALID') {
    return {
      isCrashDetected: true,
      isDegraded: true,
      classification: 'SSL_TLS_FAILURE',
      severity: 'HIGH',
      summary: `Website responded with HTTP ${status}, but its SSL/TLS certificate is ${tls.status}.`,
      evidence,
      correlatedIncidentIds,
      httpStatus: status,
      responseTimeMs: http.responseTimeMs,
      autoRepairEligibleCategory: true,
      detectedAt: now,
    };
  }

  if (http.responseTimeMs >= slowThresholdMs) {
    evidence.push(`Website responded with HTTP ${status} in ${http.responseTimeMs}ms (exceeds ${slowThresholdMs}ms threshold).`);
    return {
      isCrashDetected: false,
      isDegraded: true,
      classification: 'RESPONDING_SLOWLY',
      severity: 'MEDIUM',
      summary: `Website is reachable (HTTP ${status}) but responding slowly (${http.responseTimeMs}ms).`,
      evidence,
      correlatedIncidentIds,
      httpStatus: status,
      responseTimeMs: http.responseTimeMs,
      autoRepairEligibleCategory: false,
      detectedAt: now,
    };
  }

  evidence.push(`DNS resolved cleanly (${dns.ipv4.concat(dns.ipv6).slice(0, 3).join(', ') || 'OK'}).`);
  evidence.push(`HTTP ${status} ${http.statusText ?? 'OK'} received in ${http.responseTimeMs}ms.`);
  if (tls.status === 'VALID') {
    evidence.push(`SSL/TLS valid (${tls.protocol ?? 'TLS'}, ${tls.daysRemaining ?? '?'} days remaining).`);
  }

  return {
    isCrashDetected: false,
    isDegraded: tls.status === 'EXPIRING_SOON',
    classification: 'HEALTHY',
    severity: tls.status === 'EXPIRING_SOON' ? 'LOW' : 'INFORMATIONAL',
    summary: `Website responded normally with HTTP ${status} in ${http.responseTimeMs}ms. No website crash detected.`,
    evidence,
    correlatedIncidentIds,
    httpStatus: status,
    responseTimeMs: http.responseTimeMs,
    autoRepairEligibleCategory: false,
    detectedAt: now,
  };
}

// ---------------------------------------------------------------------------
// 2. MALWARE DETECTION AGENT (STRICTLY DETECTION-ONLY — NEVER AUTO-REPAIRS)
// ---------------------------------------------------------------------------

async function queryGoogleSafeBrowsing(
  url: string,
  apiKey: string | undefined
): Promise<{ providerStatus: ThreatProviderStatus; findings: MalwareFinding[] }> {
  if (!apiKey) {
    return {
      providerStatus: {
        provider: 'Google Safe Browsing',
        status: 'DISCONNECTED',
        verdict: 'UNAVAILABLE',
        details:
          'Google Safe Browsing API key is not configured (set GOOGLE_SAFE_BROWSING_API_KEY or configure in Integrations).',
      },
      findings: [],
    };
  }

  try {
    const endpoint = `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client: { clientId: 'project-sentinel', clientVersion: '1.0.0' },
        threatInfo: {
          threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
          platformTypes: ['ANY_PLATFORM'],
          threatEntryTypes: ['URL'],
          threatEntries: [{ url }],
        },
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 429) {
      return {
        providerStatus: {
          provider: 'Google Safe Browsing',
          status: 'RATE_LIMITED',
          verdict: 'UNAVAILABLE',
          details: 'Google Safe Browsing API returned HTTP 429 rate limit exceeded.',
        },
        findings: [],
      };
    }

    if (!res.ok) {
      const txt = await res.text();
      return {
        providerStatus: {
          provider: 'Google Safe Browsing',
          status: 'ERROR',
          verdict: 'UNAVAILABLE',
          details: `Google Safe Browsing API returned HTTP ${res.status}: ${txt.slice(0, 120)}`,
        },
        findings: [],
      };
    }

    const data = (await res.json()) as {
      matches?: Array<{ threatType?: string; platformType?: string; threat?: { url?: string } }>;
    };
    const matches = data.matches ?? [];
    if (matches.length === 0) {
      return {
        providerStatus: {
          provider: 'Google Safe Browsing',
          status: 'CONNECTED_CHECKED',
          verdict: 'CLEAN',
          details: 'No active threat matches reported by Google Safe Browsing API v4.',
        },
        findings: [],
      };
    }

    const now = new Date().toISOString();
    const findings: MalwareFinding[] = matches.map((m) => {
      const threatType = String(m.threatType ?? 'MALWARE').toUpperCase();
      const category: MalwareFinding['threatCategory'] =
        threatType === 'SOCIAL_ENGINEERING'
          ? 'PHISHING'
          : threatType === 'UNWANTED_SOFTWARE'
            ? 'UNWANTED_SOFTWARE'
            : 'MALWARE';
      return {
        id: `mal_${crypto.randomBytes(4).toString('hex')}`,
        websiteUrl: url,
        detectionTimestamp: now,
        threatCategory: category,
        severity: 'CRITICAL',
        suspiciousIndicator: `Google Safe Browsing match: ${threatType}`,
        evidence: `Threat entry ${m.threat?.url ?? url} flagged on platform ${m.platformType ?? 'ANY_PLATFORM'}.`,
        detectionSource: 'Google Safe Browsing API v4',
        confidenceLevel: 'HIGH',
        recommendedHumanAction:
          'Detection-only alert: isolate affected assets, audit server files/credentials with your security team, and request a Google Safe Browsing review after manual remediation.',
      };
    });

    return {
      providerStatus: {
        provider: 'Google Safe Browsing',
        status: 'CONNECTED_CHECKED',
        verdict: 'MALICIOUS',
        details: `Flagged ${matches.length} threat match(es): ${matches.map((m) => m.threatType).join(', ')}.`,
      },
      findings,
    };
  } catch (err) {
    return {
      providerStatus: {
        provider: 'Google Safe Browsing',
        status: 'ERROR',
        verdict: 'UNAVAILABLE',
        details: `Request failed: ${err instanceof Error ? err.message : String(err)}`,
      },
      findings: [],
    };
  }
}

async function queryVirusTotal(
  url: string,
  apiKey: string | undefined
): Promise<{ providerStatus: ThreatProviderStatus; findings: MalwareFinding[] }> {
  if (!apiKey) {
    return {
      providerStatus: {
        provider: 'VirusTotal',
        status: 'DISCONNECTED',
        verdict: 'UNAVAILABLE',
        details: 'VirusTotal API key is not configured (set VIRUSTOTAL_API_KEY or configure in Integrations).',
      },
      findings: [],
    };
  }

  try {
    const urlId = Buffer.from(url, 'utf-8').toString('base64url');
    const res = await fetch(`https://www.virustotal.com/api/v3/urls/${encodeURIComponent(urlId)}`, {
      headers: { 'x-apikey': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 404) {
      return {
        providerStatus: {
          provider: 'VirusTotal',
          status: 'CONNECTED_CHECKED',
          verdict: 'CLEAN',
          details: 'URL has no prior malicious report indexed in VirusTotal.',
        },
        findings: [],
      };
    }
    if (res.status === 429) {
      return {
        providerStatus: {
          provider: 'VirusTotal',
          status: 'RATE_LIMITED',
          verdict: 'UNAVAILABLE',
          details: 'VirusTotal API rate limit reached (HTTP 429).',
        },
        findings: [],
      };
    }
    if (!res.ok) {
      return {
        providerStatus: {
          provider: 'VirusTotal',
          status: 'ERROR',
          verdict: 'UNAVAILABLE',
          details: `VirusTotal API returned HTTP ${res.status}.`,
        },
        findings: [],
      };
    }

    const data = (await res.json()) as {
      data?: {
        attributes?: {
          last_analysis_stats?: { malicious?: number; suspicious?: number; harmless?: number; undetected?: number };
        };
      };
    };
    const stats = data.data?.attributes?.last_analysis_stats;
    const malicious = stats?.malicious ?? 0;
    const suspicious = stats?.suspicious ?? 0;

    if (malicious === 0 && suspicious === 0) {
      return {
        providerStatus: {
          provider: 'VirusTotal',
          status: 'CONNECTED_CHECKED',
          verdict: 'CLEAN',
          details: `0 malicious / 0 suspicious detections (${stats?.harmless ?? 0} harmless engines).`,
        },
        findings: [],
      };
    }

    const now = new Date().toISOString();
    const finding: MalwareFinding = {
      id: `mal_${crypto.randomBytes(4).toString('hex')}`,
      websiteUrl: url,
      detectionTimestamp: now,
      threatCategory: 'MALWARE',
      severity: malicious >= 2 ? 'CRITICAL' : 'HIGH',
      suspiciousIndicator: `VirusTotal detections: ${malicious} malicious, ${suspicious} suspicious`,
      evidence: `VirusTotal URL analysis stats: malicious=${malicious}, suspicious=${suspicious}, harmless=${stats?.harmless ?? 0}.`,
      detectionSource: 'VirusTotal API v3',
      confidenceLevel: malicious >= 2 ? 'HIGH' : 'MEDIUM',
      recommendedHumanAction:
        'Detection-only alert: review the VirusTotal vendor report, inspect web server templates/plugins for unauthorized scripts, and escalate to security operations.',
    };

    return {
      providerStatus: {
        provider: 'VirusTotal',
        status: 'CONNECTED_CHECKED',
        verdict: malicious > 0 ? 'MALICIOUS' : 'SUSPICIOUS',
        details: `${malicious} malicious and ${suspicious} suspicious engine detections.`,
      },
      findings: [finding],
    };
  } catch (err) {
    return {
      providerStatus: {
        provider: 'VirusTotal',
        status: 'ERROR',
        verdict: 'UNAVAILABLE',
        details: `Request failed: ${err instanceof Error ? err.message : String(err)}`,
      },
      findings: [],
    };
  }
}

/**
 * Pure passive inspection of fetched HTML/headers for malware & phishing indicators.
 * Never executes any script or modifies any resource.
 */
export function runPassiveMalwareInspection(params: {
  websiteUrl: string;
  finalUrl: string;
  responseBody: string;
  http: HttpCheckResult;
  securityHeaders: SecurityHeadersResult;
}): MalwareFinding[] {
  const { websiteUrl, finalUrl, responseBody, http } = params;
  const findings: MalwareFinding[] = [];
  const now = new Date().toISOString();
  const sample = responseBody.slice(0, 120_000);

  // 1. Obfuscated inline JavaScript patterns (eval + atob/unescape/fromCharCode/hex)
  const obfuscatedPatterns: Array<{ regex: RegExp; indicator: string; severity: Severity }> = [
    {
      regex: /eval\s*\(\s*(?:atob|unescape|decodeURIComponent|String\.fromCharCode)\s*\(/i,
      indicator: 'Obfuscated eval() decoding routine detected in page source',
      severity: 'HIGH',
    },
    {
      regex: /document\.write\s*\(\s*(?:unescape|atob)\s*\(/i,
      indicator: 'Encoded document.write() injection pattern detected',
      severity: 'HIGH',
    },
    {
      regex: /(?:coinhive|cryptonight|minero\.cc|webminepool|CoinImp\.Anonymous)/i,
      indicator: 'Known browser crypto-miner script signature detected',
      severity: 'CRITICAL',
    },
    {
      regex: /new\s+Function\s*\(\s*atob\s*\(/i,
      indicator: 'Dynamic base64-decoded Function() execution pattern detected',
      severity: 'HIGH',
    },
  ];

  for (const pat of obfuscatedPatterns) {
    const m = sample.match(pat.regex);
    if (m) {
      findings.push({
        id: `mal_${crypto.randomBytes(4).toString('hex')}`,
        websiteUrl,
        detectionTimestamp: now,
        threatCategory: 'OBFUSCATED_SCRIPT',
        severity: pat.severity,
        suspiciousIndicator: pat.indicator,
        evidence: `Matched passive HTML/JS signature: "${m[0].slice(0, 120)}"`,
        detectionSource: 'Passive Content Inspector',
        confidenceLevel: pat.severity === 'CRITICAL' ? 'HIGH' : 'MEDIUM',
        recommendedHumanAction:
          'Detection-only alert: manually audit templates, CMS plugins, and bundled JS assets to verify whether this script is legitimate or injected.',
      });
    }
  }

  // 2. Hidden iframe injections (0x0, display:none, visibility:hidden with external src)
  const iframeRegex = /<iframe\b[^>]*>/gi;
  let iframeMatch: RegExpExecArray | null;
  let hiddenIframeCount = 0;
  while ((iframeMatch = iframeRegex.exec(sample)) !== null) {
    const tag = iframeMatch[0];
    const hasExternalSrc = /src\s*=\s*["']https?:\/\//i.test(tag);
    const isHidden =
      /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$)|width\s*=\s*["']?0["']?|height\s*=\s*["']?0["']?/i.test(
        tag
      );
    if (hasExternalSrc && isHidden) {
      hiddenIframeCount++;
      if (hiddenIframeCount === 1) {
        findings.push({
          id: `mal_${crypto.randomBytes(4).toString('hex')}`,
          websiteUrl,
          detectionTimestamp: now,
          threatCategory: 'HIDDEN_IFRAME',
          severity: 'HIGH',
          suspiciousIndicator: 'Hidden external <iframe> injection detected',
          evidence: `Matched hidden external iframe markup: ${tag.slice(0, 160)}`,
          detectionSource: 'Passive Content Inspector',
          confidenceLevel: 'MEDIUM',
          recommendedHumanAction:
            'Detection-only alert: inspect the source template and verify why an invisible external iframe is embedded.',
        });
      }
    }
  }

  // 3. Suspicious executable / payload download links
  const execDownloadMatch = sample.match(/href\s*=\s*["'](https?:\/\/[^"']+\.(?:exe|scr|bat|ps1|vbs|msi|apk))["']/i);
  if (execDownloadMatch) {
    findings.push({
      id: `mal_${crypto.randomBytes(4).toString('hex')}`,
      websiteUrl,
      detectionTimestamp: now,
      threatCategory: 'SUSPICIOUS_DOWNLOAD',
      severity: 'MEDIUM',
      suspiciousIndicator: 'Direct link to executable payload detected on page',
      evidence: `Found executable download link: ${execDownloadMatch[1].slice(0, 160)}`,
      detectionSource: 'Passive Content Inspector',
      confidenceLevel: 'LOW',
      recommendedHumanAction:
        'Detection-only alert: verify that this downloadable binary is authorized, code-signed, and expected on this page.',
    });
  }

  // 4. Cross-domain suspicious redirects (multi-hop across unrelated domains)
  if (http.redirectChain.length > 0) {
    try {
      const startHost = new URL(websiteUrl).hostname.replace(/^www\./, '');
      const endHost = new URL(finalUrl).hostname.replace(/^www\./, '');
      if (startHost !== endHost && !endHost.endsWith(`.${startHost}`) && !startHost.endsWith(`.${endHost}`)) {
        // Only flag if multiple cross-domain hops or suspicious redirect query markers
        if (http.redirectChain.length >= 2 || /click|track|promo|verify-account|login-secure/i.test(finalUrl)) {
          findings.push({
            id: `mal_${crypto.randomBytes(4).toString('hex')}`,
            websiteUrl,
            detectionTimestamp: now,
            threatCategory: 'SUSPICIOUS_REDIRECT',
            severity: 'MEDIUM',
            suspiciousIndicator: `Cross-domain redirect chain from ${startHost} to ${endHost}`,
            evidence: `Redirected through ${http.redirectChain.length} hop(s) ending at ${finalUrl.slice(0, 160)}`,
            detectionSource: 'Passive Content Inspector',
            confidenceLevel: 'MEDIUM',
            recommendedHumanAction:
              'Detection-only alert: verify whether cross-domain redirects in your web server / DNS / CDN rules are intentional.',
          });
        }
      }
    } catch {
      // Ignore URL parse issues
    }
  }

  // 5. Credential harvesting / phishing form posting to an external origin over HTTP or unrelated domain
  const formRegex = /<form\b[^>]*action\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>/gi;
  let formMatch: RegExpExecArray | null;
  const hasPasswordInput = /<input\b[^>]*type\s*=\s*["']password["']/i.test(sample);
  if (hasPasswordInput) {
    while ((formMatch = formRegex.exec(sample)) !== null) {
      const actionUrl = formMatch[1];
      try {
        const actionParsed = new URL(actionUrl);
        const pageParsed = new URL(finalUrl);
        const actionBase = actionParsed.hostname.replace(/^www\./, '');
        const pageBase = pageParsed.hostname.replace(/^www\./, '');
        if (
          actionParsed.protocol === 'http:' ||
          (actionBase !== pageBase && !actionBase.endsWith(`.${pageBase}`))
        ) {
          findings.push({
            id: `mal_${crypto.randomBytes(4).toString('hex')}`,
            websiteUrl,
            detectionTimestamp: now,
            threatCategory: 'CREDENTIAL_HARVESTING',
            severity: 'HIGH',
            suspiciousIndicator: 'Password form submits credentials to external or unencrypted target',
            evidence: `Form action "${actionUrl.slice(0, 140)}" detected alongside password input on ${pageBase}.`,
            detectionSource: 'Passive Content Inspector',
            confidenceLevel: 'MEDIUM',
            recommendedHumanAction:
              'Detection-only alert: confirm whether this external authentication endpoint is an authorized SSO provider or unauthorized phishing injection.',
          });
          break;
        }
      } catch {
        // Ignore invalid action URL
      }
    }
  }

  return findings;
}

/**
 * Full Malware Detection Agent (STRICTLY DETECTION-ONLY).
 * Combines real Google Safe Browsing + VirusTotal (when configured) with passive content inspection.
 */
export async function runMalwareDetectionAgent(params: {
  websiteUrl: string;
  finalUrl: string;
  responseBody: string;
  http: HttpCheckResult;
  securityHeaders: SecurityHeadersResult;
  safeBrowsingApiKey?: string;
  virusTotalApiKey?: string;
}): Promise<MalwareDetectionReport> {
  const [gsb, vt] = await Promise.all([
    queryGoogleSafeBrowsing(params.finalUrl || params.websiteUrl, params.safeBrowsingApiKey),
    queryVirusTotal(params.finalUrl || params.websiteUrl, params.virusTotalApiKey),
  ]);

  const passiveFindings = runPassiveMalwareInspection(params);
  const passiveStatus: ThreatProviderStatus = {
    provider: 'Passive Content Inspector',
    status: 'CONNECTED_CHECKED',
    verdict: passiveFindings.some((f) => f.severity === 'CRITICAL')
      ? 'MALICIOUS'
      : passiveFindings.length > 0
        ? 'SUSPICIOUS'
        : 'CLEAN',
    details:
      passiveFindings.length > 0
        ? `Identified ${passiveFindings.length} passive security indicator(s) in response markup/headers.`
        : 'No obfuscated scripts, hidden external iframes, or suspicious download indicators found in fetched payload.',
  };

  const allFindings = [...gsb.findings, ...vt.findings, ...passiveFindings];
  const hasConfirmed =
    gsb.providerStatus.verdict === 'MALICIOUS' ||
    vt.providerStatus.verdict === 'MALICIOUS' ||
    allFindings.some((f) => f.confidenceLevel === 'HIGH' && f.severity === 'CRITICAL');

  const status: MalwareDetectionReport['status'] = hasConfirmed
    ? 'Malware Detected'
    : allFindings.length > 0
      ? 'Malware Suspected'
      : 'Healthy';

  const externalConnected =
    gsb.providerStatus.status === 'CONNECTED_CHECKED' || vt.providerStatus.status === 'CONNECTED_CHECKED';

  const summary =
    status === 'Malware Detected'
      ? `Malware/phishing threat detected (${allFindings.length} finding(s)). Detection-only policy active: no files or code were modified.`
      : status === 'Malware Suspected'
        ? `Suspicious malware/phishing indicator(s) found (${allFindings.length}). Detection-only policy active: manual security review required.`
        : externalConnected
          ? 'No malware or phishing indicators detected across connected threat intelligence and passive inspection.'
          : 'No passive malware indicators detected in response markup. External threat intelligence providers (Google Safe Browsing / VirusTotal) are not currently connected.';

  return {
    policy: 'DETECTION_ONLY',
    autoRepairAllowed: false,
    autoRepairTriggered: false,
    status,
    summary,
    providerStatuses: [gsb.providerStatus, vt.providerStatus, passiveStatus],
    findings: allFindings,
    scannedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 3. SPAM DETECTION AGENT (STRICTLY DETECTION-ONLY — NEVER AUTO-REPAIRS)
// ---------------------------------------------------------------------------

export function computeContentFingerprint(html: string): {
  hash: string;
  title: string | null;
  externalLinkCount: number;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140) : null;
  const visibleText = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50_000);
  const hash = crypto.createHash('sha256').update(visibleText).digest('hex').slice(0, 24);
  const externalLinks = html.match(/<a\b[^>]*href\s*=\s*["']https?:\/\//gi) ?? [];
  return { hash, title, externalLinkCount: externalLinks.length };
}

/**
 * Pure passive Spam Detection Agent (STRICTLY DETECTION-ONLY).
 */
export function runSpamDetectionAgent(params: {
  websiteUrl: string;
  finalUrl: string;
  responseBody: string;
  authorizedBaseline?: Pick<AuthorizedWebsiteConfig, 'baselineContentHash' | 'baselineTitle' | 'baselineLinkCount'> | null;
}): SpamDetectionReport {
  const { websiteUrl, finalUrl, responseBody, authorizedBaseline } = params;
  const now = new Date().toISOString();
  const sample = responseBody.slice(0, 120_000);
  const findings: SpamFinding[] = [];

  if (!sample.trim()) {
    return {
      policy: 'DETECTION_ONLY',
      autoRepairAllowed: false,
      autoRepairTriggered: false,
      status: 'Healthy',
      summary: 'No HTML content available to inspect for spam indicators.',
      findings: [],
      baselineComparison: {
        hasBaseline: Boolean(authorizedBaseline?.baselineContentHash),
        changed: false,
        summary: 'No HTML body returned for baseline comparison.',
      },
      scannedAt: now,
    };
  }

  // 1. Hidden spam links inside display:none / visibility:hidden / font-size:0 / off-screen containers
  const hiddenContainerRegex =
    /<(?:div|span|p|ul|section)\b[^>]*style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$)|font-size\s*:\s*0|left\s*:\s*-\d{3,4}px|text-indent\s*:\s*-\d{3,4}px)[^"']*["'][^>]*>([\s\S]{0,4000}?)<\/(?:div|span|p|ul|section)>/gi;
  let hiddenMatch: RegExpExecArray | null;
  let hiddenLinksFound = 0;
  let hiddenEvidence = '';
  while ((hiddenMatch = hiddenContainerRegex.exec(sample)) !== null) {
    const innerLinks = hiddenMatch[1].match(/<a\b[^>]*href\s*=\s*["']https?:\/\/[^"']+["'][^>]*>/gi) ?? [];
    if (innerLinks.length > 0) {
      hiddenLinksFound += innerLinks.length;
      if (!hiddenEvidence) hiddenEvidence = innerLinks.slice(0, 3).join(' | ').slice(0, 220);
    }
  }
  if (hiddenLinksFound >= 2) {
    findings.push({
      id: `spm_${crypto.randomBytes(4).toString('hex')}`,
      classification: 'HIDDEN_SPAM_LINKS',
      suspiciousContentDetected: `${hiddenLinksFound} hidden external hyperlink(s) inside CSS-concealed container(s)`,
      affectedUrl: finalUrl || websiteUrl,
      evidence: hiddenEvidence,
      detectionTime: now,
      severity: hiddenLinksFound >= 5 ? 'HIGH' : 'MEDIUM',
      confidenceLevel: hiddenLinksFound >= 5 ? 'HIGH' : 'MEDIUM',
      recommendedHumanAction:
        'Detection-only alert: inspect page HTML/CMS themes for hidden SEO link spam injections and remove unauthorized markup manually.',
    });
  }

  // 2. SEO spam / pharma / gambling / scam keyword clusters
  const visibleText = sample
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();

  const seoSpamClusters = [
    /\bbuy\s+(?:cheap\s+)?(?:viagra|cialis|levitra|xanax|tramadol)\b/g,
    /\b(?:online\s+casino|slot\s+gacor|judi\s+online|poker\s+bonus|free\s+spins\s+no\s+deposit)\b/g,
    /\b(?:payday\s+loan\s+instant|guaranteed\s+crypto\s+profit|double\s+your\s+bitcoin)\b/g,
    /\b(?:cheap\s+replica\s+rolex|buy\s+fake\s+passport|essay\s+writing\s+service\s+cheap)\b/g,
  ];
  const matchedSpamTerms: string[] = [];
  for (const rx of seoSpamClusters) {
    const hits = visibleText.match(rx) ?? [];
    if (hits.length > 0) {
      matchedSpamTerms.push(...hits.slice(0, 3));
    }
  }
  if (matchedSpamTerms.length >= 2) {
    findings.push({
      id: `spm_${crypto.randomBytes(4).toString('hex')}`,
      classification: 'SEO_SPAM',
      suspiciousContentDetected: `High-risk spam keyword cluster (${matchedSpamTerms.slice(0, 5).join(', ')})`,
      affectedUrl: finalUrl || websiteUrl,
      evidence: `Detected ${matchedSpamTerms.length} spam keyword match(es) in rendered page text.`,
      detectionTime: now,
      severity: matchedSpamTerms.length >= 4 ? 'HIGH' : 'MEDIUM',
      confidenceLevel: matchedSpamTerms.length >= 4 ? 'HIGH' : 'MEDIUM',
      recommendedHumanAction:
        'Detection-only alert: check for Japanese/pharma/casino SEO spam defacement in CMS database posts, templates, and sitemap files.',
    });
  }

  // 3. Suspicious meta-refresh redirect to external domain
  const metaRefresh = sample.match(/<meta\b[^>]*http-equiv\s*=\s*["']refresh["'][^>]*content\s*=\s*["'][^"']*url\s*=\s*(https?:\/\/[^"'\s>]+)/i);
  if (metaRefresh) {
    try {
      const targetHost = new URL(metaRefresh[1]).hostname.replace(/^www\./, '');
      const currentHost = new URL(finalUrl || websiteUrl).hostname.replace(/^www\./, '');
      if (targetHost !== currentHost && !targetHost.endsWith(`.${currentHost}`)) {
        findings.push({
          id: `spm_${crypto.randomBytes(4).toString('hex')}`,
          classification: 'UNAUTHORIZED_REDIRECT',
          suspiciousContentDetected: `HTML meta-refresh redirect to external domain ${targetHost}`,
          affectedUrl: finalUrl || websiteUrl,
          evidence: `Matched meta refresh tag pointing to ${metaRefresh[1].slice(0, 160)}`,
          detectionTime: now,
          severity: 'HIGH',
          confidenceLevel: 'MEDIUM',
          recommendedHumanAction:
            'Detection-only alert: review the <head> template for injected meta-refresh redirects.',
        });
      }
    } catch {
      // Ignore malformed refresh URL
    }
  }

  // 4. Unwanted ad / popunder script networks
  const adInjectMatch = sample.match(
    /(?:popads\.net|popcash\.net|propellerads\.com|adcash\.com|juicyads\.com|exoclick\.com)/i
  );
  if (adInjectMatch) {
    findings.push({
      id: `spm_${crypto.randomBytes(4).toString('hex')}`,
      classification: 'AD_POPUNDER_INJECTION',
      suspiciousContentDetected: `Aggressive popunder/ad network reference (${adInjectMatch[0]})`,
      affectedUrl: finalUrl || websiteUrl,
      evidence: `Found script/domain reference "${adInjectMatch[0]}" in page markup.`,
      detectionTime: now,
      severity: 'MEDIUM',
      confidenceLevel: 'MEDIUM',
      recommendedHumanAction:
        'Detection-only alert: confirm whether this ad network is authorized; if not, audit third-party plugins and footer scripts.',
    });
  }

  // 5. Excessive outbound external links to unique domains (link farm indicator)
  const linkMatches = sample.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/gi) ?? [];
  const externalDomains = new Set<string>();
  let pageBaseHost = '';
  try {
    pageBaseHost = new URL(finalUrl || websiteUrl).hostname.replace(/^www\./, '');
  } catch {
    pageBaseHost = '';
  }
  for (const lm of linkMatches) {
    const m = lm.match(/https?:\/\/[^"']+/i);
    if (!m) continue;
    try {
      const h = new URL(m[0]).hostname.replace(/^www\./, '');
      if (pageBaseHost && h !== pageBaseHost && !h.endsWith(`.${pageBaseHost}`)) {
        externalDomains.add(h);
      }
    } catch {
      // Ignore malformed href
    }
  }
  if (externalDomains.size >= 45) {
    findings.push({
      id: `spm_${crypto.randomBytes(4).toString('hex')}`,
      classification: 'EXCESSIVE_EXTERNAL_LINKS',
      suspiciousContentDetected: `Unusually high number of distinct external outbound domains (${externalDomains.size})`,
      affectedUrl: finalUrl || websiteUrl,
      evidence: `Sample external domains: ${Array.from(externalDomains).slice(0, 6).join(', ')}`,
      detectionTime: now,
      severity: 'MEDIUM',
      confidenceLevel: 'LOW',
      recommendedHumanAction:
        'Detection-only alert: verify whether outbound links on this page are legitimate directory/editorial links or injected link spam.',
    });
  }

  // 6. Baseline content tampering comparison (for verified/authorized sites with stored baseline)
  const currentFp = computeContentFingerprint(sample);
  let baselineComparison = {
    hasBaseline: false,
    changed: false,
    summary: 'No stored trusted content baseline for this website yet.',
  };

  if (authorizedBaseline?.baselineContentHash) {
    const hashChanged = authorizedBaseline.baselineContentHash !== currentFp.hash;
    const titleChanged =
      Boolean(authorizedBaseline.baselineTitle) &&
      Boolean(currentFp.title) &&
      authorizedBaseline.baselineTitle !== currentFp.title;
    const linkSurge =
      typeof authorizedBaseline.baselineLinkCount === 'number' &&
      currentFp.externalLinkCount > authorizedBaseline.baselineLinkCount + 25;

    baselineComparison = {
      hasBaseline: true,
      changed: hashChanged || titleChanged || linkSurge,
      summary:
        titleChanged || linkSurge
          ? `Significant change vs trusted baseline (title changed=${titleChanged}, external links ${authorizedBaseline.baselineLinkCount ?? 0} -> ${currentFp.externalLinkCount}).`
          : hashChanged
            ? 'Page content hash changed since last trusted baseline snapshot (normal updates can also change content hash).'
            : 'Page content matches trusted baseline fingerprint.',
    };

    if (titleChanged && linkSurge) {
      findings.push({
        id: `spm_${crypto.randomBytes(4).toString('hex')}`,
        classification: 'BASELINE_CONTENT_TAMPERING',
        suspiciousContentDetected: 'Unexpected page title change combined with sudden external link surge vs baseline',
        affectedUrl: finalUrl || websiteUrl,
        evidence: `Baseline title "${authorizedBaseline.baselineTitle}" -> "${currentFp.title}"; external links ${authorizedBaseline.baselineLinkCount} -> ${currentFp.externalLinkCount}.`,
        detectionTime: now,
        severity: 'HIGH',
        confidenceLevel: 'HIGH',
        recommendedHumanAction:
          'Detection-only alert: review recent deployments and inspect web root/CMS content for unauthorized spam defacement.',
      });
    }
  }

  const hasConfirmedSpam = findings.some((f) => f.confidenceLevel === 'HIGH');
  const status: SpamDetectionReport['status'] = hasConfirmedSpam
    ? 'Spam Detected'
    : findings.length > 0
      ? 'Spam Suspected'
      : 'Healthy';

  const summary =
    status === 'Spam Detected'
      ? `Spam/content abuse detected (${findings.length} finding(s)). Detection-only policy active: Sentinel will never auto-modify website content.`
      : status === 'Spam Suspected'
        ? `Potential spam indicators detected (${findings.length}). Detection-only policy active: manual content review recommended.`
        : 'No spam links, SEO keyword stuffing, or unauthorized ad/redirect injections detected in fetched page content.';

  return {
    policy: 'DETECTION_ONLY',
    autoRepairAllowed: false,
    autoRepairTriggered: false,
    status,
    summary,
    findings,
    baselineComparison,
    scannedAt: now,
  };
}

// ---------------------------------------------------------------------------
// 4. AUTHORIZED CRASH RECOVERY POLICY GATE (Strict Separation of Duties)
// ---------------------------------------------------------------------------

export interface AutoRepairPolicyDecision {
  eligibleForAutonomousExecution: boolean;
  selectedOperation: AuthorizedRecoveryOperation | null;
  reason: string;
  repairEligibility:
    | 'AUTO_REPAIR_AUTHORIZED'
    | 'AUTHORIZATION_REQUIRED'
    | 'NOT_NEEDED_HEALTHY'
    | 'DETECTION_ONLY_SECURITY';
}

/**
 * Enforces strict separation of duties:
 * - Malware & Spam NEVER trigger Auto Repair.
 * - Unverified websites NEVER execute infrastructure changes.
 * - Confirmed crashes on verified, auto-repair-enabled websites automatically select
 *   a matching pre-approved recovery operation.
 */
export function evaluateWebsiteAutoRepairPolicy(params: {
  crashReport: CrashDetectionReport;
  malwareReport: MalwareDetectionReport;
  spamReport: SpamDetectionReport;
  authorizedSite: AuthorizedWebsiteConfig | null;
  githubConnected: boolean;
}): AutoRepairPolicyDecision {
  const { crashReport, malwareReport, spamReport, authorizedSite, githubConnected } = params;

  // No crash detected
  if (!crashReport.isCrashDetected) {
    if (malwareReport.status !== 'Healthy' || spamReport.status !== 'Healthy') {
      return {
        eligibleForAutonomousExecution: false,
        selectedOperation: null,
        reason:
          'Only security/content findings (malware or spam) were detected. Malware and Spam Detection Agents are strictly detection-only and never trigger Auto Repair.',
        repairEligibility: 'DETECTION_ONLY_SECURITY',
      };
    }
    return {
      eligibleForAutonomousExecution: false,
      selectedOperation: null,
      reason: 'Website is healthy or does not have a confirmed crash requiring autonomous infrastructure recovery.',
      repairEligibility: 'NOT_NEEDED_HEALTHY',
    };
  }

  // Confirmed website crash! Now strictly verify ownership & authorization policy.
  if (!authorizedSite || authorizedSite.ownershipStatus !== 'VERIFIED') {
    return {
      eligibleForAutonomousExecution: false,
      selectedOperation: null,
      reason:
        'Website ownership/authorization is not verified. Register and verify this website under Auto Repair > Authorized Websites before autonomous crash recovery can run.',
      repairEligibility: 'AUTHORIZATION_REQUIRED',
    };
  }

  if (!authorizedSite.autoRepairEnabled) {
    return {
      eligibleForAutonomousExecution: false,
      selectedOperation: null,
      reason:
        'Website ownership is verified, but Autonomous Crash Recovery is disabled in its policy settings. Enable Auto Repair Policy to allow automatic crash remediation.',
      repairEligibility: 'AUTHORIZATION_REQUIRED',
    };
  }

  // Select best root-cause-matched operation from the website's pre-approved allowlist
  const preferredOrder: AuthorizedRecoveryOperation[] = (() => {
    switch (crashReport.classification) {
      case 'BACKEND_UNAVAILABLE':
      case 'COMPLETELY_UNAVAILABLE':
      case 'NETWORK_CONNECTIVITY':
        return [
          'RESTART_SERVICE',
          'RESTART_CONTAINER',
          'TRIGGER_RECOVERY_WEBHOOK',
          'ROLLBACK_DEPLOYMENT',
          'SCALE_INSTANCE',
          'CREATE_GITHUB_FIX_BRANCH',
        ];
      case 'REDIRECT_FAILURE':
      case 'SSL_TLS_FAILURE':
        return [
          'RESTORE_CONFIGURATION',
          'ROLLBACK_DEPLOYMENT',
          'TRIGGER_RECOVERY_WEBHOOK',
          'CLEAR_CACHE',
          'CREATE_GITHUB_FIX_BRANCH',
        ];
      case 'FRONTEND_ERROR':
        return [
          'ROLLBACK_DEPLOYMENT',
          'CLEAR_CACHE',
          'TRIGGER_RECOVERY_WEBHOOK',
          'CREATE_GITHUB_FIX_BRANCH',
        ];
      default:
        return ['TRIGGER_RECOVERY_WEBHOOK', 'RESTART_SERVICE', 'ROLLBACK_DEPLOYMENT', 'CREATE_GITHUB_FIX_BRANCH'];
    }
  })();

  const hasRecoveryEndpoint = Boolean(authorizedSite.recoveryEndpointUrl?.trim());
  const selected = preferredOrder.find((op) => {
    if (!authorizedSite.allowedOperations.includes(op)) return false;
    if (op === 'CREATE_GITHUB_FIX_BRANCH') return githubConnected;
    return hasRecoveryEndpoint;
  });

  if (!selected) {
    return {
      eligibleForAutonomousExecution: false,
      selectedOperation: null,
      reason:
        'Website is verified and Auto Repair is enabled, but no authorized recovery endpoint or matching pre-approved operation is connected for this failure class.',
      repairEligibility: 'AUTHORIZATION_REQUIRED',
    };
  }

  return {
    eligibleForAutonomousExecution: true,
    selectedOperation: selected,
    reason: `Confirmed website crash (${crashReport.classification}) on verified website "${authorizedSite.hostname}". Pre-approved operation ${selected} authorized for autonomous execution.`,
    repairEligibility: 'AUTO_REPAIR_AUTHORIZED',
  };
}
