import dns from 'node:dns/promises';
import net from 'node:net';
import type { IntegrationConfig, IntegrationProvider } from '../../shared/types.ts';
import {
  clearIntegrationSecret,
  getIntegrationSecret,
  publishStreamEvent,
  sentinelStore,
  setIntegrationSecret,
} from '../store/sentinelStore.ts';

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

/**
 * SSRF guard for any user-provided outbound URL.
 */
export async function validateOutboundUrl(rawUrl: string): Promise<{ valid: boolean; reason?: string; parsed?: URL }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http:// and https:// endpoints are permitted.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { valid: false, reason: 'Loopback and internal hostnames are blocked for security.' };
  }

  if (net.isIP(host)) {
    if (isPrivateOrLoopbackIp(host)) {
      return { valid: false, reason: 'Private, link-local, or loopback IP addresses are blocked.' };
    }
    return { valid: true, parsed };
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const addr of resolved) {
      if (isPrivateOrLoopbackIp(addr.address)) {
        return { valid: false, reason: 'Target hostname resolves to a private or loopback IP address.' };
      }
    }
  } catch {
    return { valid: false, reason: `Unable to resolve hostname "${host}".` };
  }

  return { valid: true, parsed };
}

export function configureIntegration(
  provider: IntegrationProvider,
  payload: {
    endpointUrl?: string;
    projectOrRepo?: string;
    secrets?: Record<string, string>;
  }
): IntegrationConfig {
  const state = sentinelStore.getState();
  const integration = state.integrations.find((i) => i.provider === provider);
  if (!integration) {
    throw new Error(`Unknown integration provider: ${provider}`);
  }

  if (typeof payload.endpointUrl === 'string' && payload.endpointUrl.trim()) {
    integration.endpointUrl = payload.endpointUrl.trim();
  }
  if (typeof payload.projectOrRepo === 'string') {
    integration.projectOrRepo = payload.projectOrRepo.trim();
  }
  if (payload.secrets && Object.keys(payload.secrets).length > 0) {
    setIntegrationSecret(provider, payload.secrets);
    integration.hasSecretSaved = true;
  }

  const secrets = getIntegrationSecret(provider);
  const hasSecret = Object.keys(secrets).length > 0;
  integration.hasSecretSaved = hasSecret;

  const hasAllRequired = integration.requiredFields.every((f) => {
    if (!f.required) return true;
    if (f.key === 'endpointUrl') return Boolean(integration.endpointUrl);
    if (f.key === 'projectOrRepo') return Boolean(integration.projectOrRepo);
    return Boolean(secrets[f.key]);
  });

  integration.configured = hasAllRequired;
  if (!hasAllRequired) {
    integration.status = 'CONFIGURATION_REQUIRED';
  } else if (integration.status === 'CONFIGURATION_REQUIRED') {
    integration.status = 'DISCONNECTED';
  }
  integration.lastError = null;

  sentinelStore.save();
  publishStreamEvent('integration_updated', state.settings.operatingMode, {
    provider,
    status: integration.status,
  });
  return integration;
}

export function disconnectIntegration(provider: IntegrationProvider, clearSecrets = false): IntegrationConfig {
  const state = sentinelStore.getState();
  const integration = state.integrations.find((i) => i.provider === provider);
  if (!integration) {
    throw new Error(`Unknown integration provider: ${provider}`);
  }
  integration.status = integration.configured && !clearSecrets ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED';
  integration.monitoringActive = false;
  if (clearSecrets) {
    clearIntegrationSecret(provider);
    integration.hasSecretSaved = false;
    integration.configured = false;
  }
  sentinelStore.save();
  publishStreamEvent('integration_updated', state.settings.operatingMode, {
    provider,
    status: integration.status,
  });
  return integration;
}

export async function testIntegrationConnection(
  provider: IntegrationProvider
): Promise<{
  ok: boolean;
  status: IntegrationConfig['status'];
  message: string;
  details?: Record<string, unknown>;
  integration: IntegrationConfig;
}> {
  const state = sentinelStore.getState();
  const integration = state.integrations.find((i) => i.provider === provider);
  if (!integration) {
    throw new Error(`Unknown integration provider: ${provider}`);
  }

  const secrets = getIntegrationSecret(provider);
  const now = new Date().toISOString();
  integration.lastTestedAt = now;

  try {
    if (provider === 'custom_webhook') {
      integration.status = 'CONNECTED';
      integration.configured = true;
      integration.lastError = null;
      sentinelStore.save();
      publishStreamEvent('integration_updated', state.settings.operatingMode, {
        provider,
        status: integration.status,
      });
      return {
        ok: true,
        status: 'CONNECTED',
        message: 'Custom Webhook receiver /api/webhooks/logs is active and ready to accept JSON/log POST events.',
        details: { endpoint: '/api/webhooks/logs', secretConfigured: Boolean(secrets.secret || process.env.SENTINEL_WEBHOOK_SECRET) },
        integration,
      };
    }

    if (!integration.configured) {
      integration.status = 'CONFIGURATION_REQUIRED';
      integration.lastError = 'Missing required credentials or repository/project settings.';
      sentinelStore.save();
      return {
        ok: false,
        status: 'CONFIGURATION_REQUIRED',
        message: 'Configuration required: complete all required fields and save credentials before testing.',
        integration,
      };
    }

    if (provider === 'github') {
      const token = secrets.token || process.env.GITHUB_TOKEN;
      const repoSlug = integration.projectOrRepo;
      if (!token || !repoSlug || !repoSlug.includes('/')) {
        integration.status = 'CONFIGURATION_REQUIRED';
        integration.lastError = 'Provide owner/repo and a GitHub Personal Access Token.';
        sentinelStore.save();
        return { ok: false, status: 'CONFIGURATION_REQUIRED', message: integration.lastError, integration };
      }

      const [owner, repo] = repoSlug.split('/');
      const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'project-sentinel-sre',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        const errText = await res.text();
        integration.status = 'ERROR';
        integration.lastError = `GitHub API returned HTTP ${res.status}: ${errText.slice(0, 160)}`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      const repoData = (await res.json()) as { full_name?: string; default_branch?: string; private?: boolean };
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      publishStreamEvent('integration_updated', state.settings.operatingMode, { provider, status: 'CONNECTED' });
      return {
        ok: true,
        status: 'CONNECTED',
        message: `Connected to GitHub repository ${repoData.full_name} (default branch: ${repoData.default_branch}).`,
        details: { repo: repoData.full_name, defaultBranch: repoData.default_branch, private: repoData.private },
        integration,
      };
    }

    if (provider === 'sentry') {
      const token = secrets.token || process.env.SENTRY_AUTH_TOKEN;
      const [org, proj] = integration.projectOrRepo.split('/');
      if (!token || !org || !proj) {
        integration.status = 'CONFIGURATION_REQUIRED';
        integration.lastError = 'Provide org/project and Sentry Auth Token.';
        sentinelStore.save();
        return { ok: false, status: 'CONFIGURATION_REQUIRED', message: integration.lastError, integration };
      }
      const res = await fetch(
        `https://sentry.io/api/0/projects/${encodeURIComponent(org)}/${encodeURIComponent(proj)}/`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!res.ok) {
        integration.status = 'ERROR';
        integration.lastError = `Sentry API returned HTTP ${res.status}`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      return { ok: true, status: 'CONNECTED', message: `Connected to Sentry project ${org}/${proj}.`, integration };
    }

    if (provider === 'datadog') {
      const apiKey = secrets.apiKey || process.env.DATADOG_API_KEY;
      const urlCheck = await validateOutboundUrl(integration.endpointUrl || 'https://api.datadoghq.com');
      if (!urlCheck.valid || !apiKey) {
        integration.status = 'ERROR';
        integration.lastError = urlCheck.reason ?? 'Missing Datadog API key.';
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      const validateUrl = new URL('/api/v1/validate', urlCheck.parsed!.origin).toString();
      const res = await fetch(validateUrl, {
        headers: { 'DD-API-KEY': apiKey },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        integration.status = 'ERROR';
        integration.lastError = `Datadog validation failed (HTTP ${res.status})`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      return { ok: true, status: 'CONNECTED', message: 'Datadog API key validated successfully.', integration };
    }

    if (provider === 'new_relic') {
      const apiKey = secrets.apiKey || process.env.NEW_RELIC_API_KEY;
      if (!apiKey) {
        integration.status = 'CONFIGURATION_REQUIRED';
        integration.lastError = 'Missing New Relic User API key.';
        sentinelStore.save();
        return { ok: false, status: 'CONFIGURATION_REQUIRED', message: integration.lastError, integration };
      }
      const res = await fetch('https://api.newrelic.com/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'API-Key': apiKey },
        body: JSON.stringify({ query: '{ actor { user { email } } }' }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        integration.status = 'ERROR';
        integration.lastError = `New Relic NerdGraph returned HTTP ${res.status}`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      return { ok: true, status: 'CONNECTED', message: 'Connected to New Relic NerdGraph API.', integration };
    }

    if (provider === 'gcp_logging') {
      const token = secrets.token;
      const projectId = integration.projectOrRepo;
      const res = await fetch(
        `https://logging.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/logs?pageSize=1`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!res.ok) {
        integration.status = 'ERROR';
        integration.lastError = `Google Cloud Logging returned HTTP ${res.status}`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      return { ok: true, status: 'CONNECTED', message: `Connected to Google Cloud Logging (${projectId}).`, integration };
    }

    if (provider === 'aws_cloudwatch') {
      integration.status = 'ERROR';
      integration.lastError =
        'AWS SigV4 direct polling requires an AWS IAM forwarder. Configure a CloudWatch Lambda forwarder pointing to /api/webhooks/logs to stream logs securely.';
      sentinelStore.save();
      return { ok: false, status: 'ERROR', message: integration.lastError, integration };
    }

    if (provider === 'generic_rest') {
      const urlCheck = await validateOutboundUrl(integration.endpointUrl);
      if (!urlCheck.valid) {
        integration.status = 'ERROR';
        integration.lastError = urlCheck.reason ?? 'Invalid endpoint URL.';
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      const headers: Record<string, string> = { 'User-Agent': 'project-sentinel-sre' };
      if (secrets.token) {
        headers.Authorization = `Bearer ${secrets.token}`;
      }
      const start = Date.now();
      const res = await fetch(urlCheck.parsed!.toString(), {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        integration.status = 'ERROR';
        integration.lastError = `Endpoint responded with HTTP ${res.status} (${latencyMs}ms).`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      publishStreamEvent('integration_updated', state.settings.operatingMode, { provider, status: 'CONNECTED' });
      return {
        ok: true,
        status: 'CONNECTED',
        message: `Connected to ${urlCheck.parsed!.origin} (HTTP ${res.status}, ${latencyMs}ms).`,
        details: { statusCode: res.status, latencyMs },
        integration,
      };
    }

    if (provider === 'google_safe_browsing') {
      const apiKey = secrets.apiKey || process.env.GOOGLE_SAFE_BROWSING_API_KEY;
      if (!apiKey) {
        integration.status = 'CONFIGURATION_REQUIRED';
        integration.lastError = 'Missing Google Safe Browsing API key.';
        sentinelStore.save();
        return { ok: false, status: 'CONFIGURATION_REQUIRED', message: integration.lastError, integration };
      }
      const res = await fetch(
        `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client: { clientId: 'project-sentinel', clientVersion: '1.0.0' },
            threatInfo: {
              threatTypes: ['MALWARE'],
              platformTypes: ['ANY_PLATFORM'],
              threatEntryTypes: ['URL'],
              threatEntries: [{ url: 'https://example.com/' }],
            },
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!res.ok) {
        const txt = await res.text();
        integration.status = 'ERROR';
        integration.lastError = `Google Safe Browsing returned HTTP ${res.status}: ${txt.slice(0, 140)}`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      publishStreamEvent('integration_updated', state.settings.operatingMode, { provider, status: 'CONNECTED' });
      return {
        ok: true,
        status: 'CONNECTED',
        message: 'Google Safe Browsing API v4 validated and connected for live URL malware/phishing checks.',
        integration,
      };
    }

    if (provider === 'virustotal') {
      const apiKey = secrets.apiKey || process.env.VIRUSTOTAL_API_KEY;
      if (!apiKey) {
        integration.status = 'CONFIGURATION_REQUIRED';
        integration.lastError = 'Missing VirusTotal API key.';
        sentinelStore.save();
        return { ok: false, status: 'CONFIGURATION_REQUIRED', message: integration.lastError, integration };
      }
      const urlId = Buffer.from('https://example.com/', 'utf-8').toString('base64url');
      const res = await fetch(`https://www.virustotal.com/api/v3/urls/${encodeURIComponent(urlId)}`, {
        headers: { 'x-apikey': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok && res.status !== 404) {
        integration.status = 'ERROR';
        integration.lastError = `VirusTotal API returned HTTP ${res.status}.`;
        sentinelStore.save();
        return { ok: false, status: 'ERROR', message: integration.lastError, integration };
      }
      integration.status = 'CONNECTED';
      integration.lastError = null;
      sentinelStore.save();
      publishStreamEvent('integration_updated', state.settings.operatingMode, { provider, status: 'CONNECTED' });
      return {
        ok: true,
        status: 'CONNECTED',
        message: 'VirusTotal API v3 validated and connected for live URL threat reputation checks.',
        integration,
      };
    }

    return { ok: false, status: 'ERROR', message: 'Unsupported provider.', integration };
  } catch (err) {
    integration.status = 'ERROR';
    integration.lastError = err instanceof Error ? err.message : String(err);
    sentinelStore.save();
    return {
      ok: false,
      status: 'ERROR',
      message: `Connection test failed: ${integration.lastError}`,
      integration,
    };
  }
}

/**
 * Real GitHub branch creation when GitHub integration is connected.
 */
export async function createGitHubRepairBranch(branchName: string): Promise<{
  created: boolean;
  branchName: string;
  branchUrl: string | null;
  reason: string;
}> {
  const state = sentinelStore.getState();
  const gh = state.integrations.find((i) => i.provider === 'github');
  const secrets = getIntegrationSecret('github');
  const token = secrets.token || process.env.GITHUB_TOKEN;

  if (!gh || gh.status !== 'CONNECTED' || !token || !gh.projectOrRepo.includes('/')) {
    return {
      created: false,
      branchName,
      branchUrl: null,
      reason:
        'GitHub integration is not connected. Configure and test GitHub on the Integrations page to create real repository repair branches.',
    };
  }

  const [owner, repo] = gh.projectOrRepo.split('/');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'project-sentinel-sre',
  };

  const repoRes = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!repoRes.ok) {
    return { created: false, branchName, branchUrl: null, reason: `GitHub repo lookup failed (HTTP ${repoRes.status}).` };
  }
  const repoJson = (await repoRes.json()) as { default_branch: string };
  const refRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(repoJson.default_branch)}`,
    { headers, signal: AbortSignal.timeout(8000) }
  );
  if (!refRes.ok) {
    return { created: false, branchName, branchUrl: null, reason: `Could not read base branch ref (HTTP ${refRes.status}).` };
  }
  const refJson = (await refRes.json()) as { object: { sha: string } };

  const createRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: refJson.object.sha,
      }),
      signal: AbortSignal.timeout(8000),
    }
  );

  if (!createRes.ok) {
    const txt = await createRes.text();
    return {
      created: false,
      branchName,
      branchUrl: null,
      reason: `GitHub branch creation returned HTTP ${createRes.status}: ${txt.slice(0, 140)}`,
    };
  }

  return {
    created: true,
    branchName,
    branchUrl: `https://github.com/${owner}/${repo}/tree/${branchName}`,
    reason: `Created repair branch ${branchName} from ${repoJson.default_branch}.`,
  };
}
