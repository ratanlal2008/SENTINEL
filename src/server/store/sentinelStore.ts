import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACTIVE_AGENT_NAMES,
  type AgentName,
  type AgentRunRecord,
  type AuditEvent,
  type AuthorizedWebsiteConfig,
  type DebuggerSessionRecord,
  type FixHistoryEntry,
  type HawkeyeConfig,
  type HawkeyeExecutionRecord,
  type Incident,
  type IntegrationConfig,
  type IntegrationProvider,
  type NormalizedLog,
  type OperatingMode,
  type PerformanceSnapshot,
  type RepairMode,
  type RepairRecord,
  type SentinelStreamEvent,
  type WebsiteInvestigationReport,
} from '../../shared/types.ts';
import { computeFingerprint } from '../core/logParser.ts';

export interface SentinelSettings {
  operatingMode: OperatingMode;
  defaultRepairMode: RepairMode;
  retentionMaxLogs: number;
  retentionMaxIncidents: number;
  autoRollbackOnHealthFail: boolean;
  monitoringActive: boolean;
}

export interface PersistedStoreState {
  logs: NormalizedLog[];
  incidents: Incident[];
  repairs: RepairRecord[];
  performanceSnapshots: PerformanceSnapshot[];
  fixHistory: FixHistoryEntry[];
  integrations: IntegrationConfig[];
  auditLogs: AuditEvent[];
  websiteScans: WebsiteInvestigationReport[];
  authorizedWebsites: AuthorizedWebsiteConfig[];
  hawkeyeConfig: HawkeyeConfig;
  hawkeyeExecutions: HawkeyeExecutionRecord[];
  debuggerSessions: DebuggerSessionRecord[];
  settings: SentinelSettings;
}

export function buildDefaultHawkeyeConfig(): HawkeyeConfig {
  return {
    enabled: true,
    autoInvestigateIncidents: true,
    autoRepairAuthorizedWebsites: true,
    allowedRepairOperations: [
      'RESTART_SERVICE',
      'RESTART_CONTAINER',
      'ROLLBACK_DEPLOYMENT',
      'CLEAR_CACHE',
      'RESTORE_CONFIGURATION',
      'TRIGGER_RECOVERY_WEBHOOK',
      'CREATE_GITHUB_FIX_BRANCH',
    ],
    maxRepairAttempts: 2,
    repairTimeoutSec: 45,
    autoRollbackOnFailure: true,
    monitoringIntegration: 'All Connected Monitoring & Log Sources',
    deploymentIntegration: 'Authorized Recovery Webhooks & GitHub',
    activityLoggingEnabled: true,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  };
}

const DATA_DIR = path.resolve(process.cwd(), '.sentinel-data');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');

// Server-only in-memory secret vaults (never persisted to client responses or plaintext store)
const integrationSecrets = new Map<IntegrationProvider, Record<string, string>>();
const websiteRecoverySecrets = new Map<string, string>();

type SSEListener = (event: SentinelStreamEvent) => void;
const sseListeners = new Set<SSEListener>();

export function subscribeSSE(listener: SSEListener): () => void {
  sseListeners.add(listener);
  return () => {
    sseListeners.delete(listener);
  };
}

export function publishStreamEvent(
  type: SentinelStreamEvent['type'],
  mode: OperatingMode,
  payload: Record<string, unknown>
): SentinelStreamEvent {
  const event: SentinelStreamEvent = {
    id: `evt_${crypto.randomBytes(6).toString('hex')}`,
    type,
    timestamp: new Date().toISOString(),
    mode,
    payload,
  };
  for (const listener of sseListeners) {
    try {
      listener(event);
    } catch {
      // Ignore closed client listener errors
    }
  }
  return event;
}

export function getActiveSSEClientCount(): number {
  return sseListeners.size;
}

export function setIntegrationSecret(provider: IntegrationProvider, secrets: Record<string, string>): void {
  const existing = integrationSecrets.get(provider) ?? {};
  const cleaned: Record<string, string> = { ...existing };
  for (const [k, v] of Object.entries(secrets)) {
    if (typeof v === 'string' && v.trim().length > 0) {
      cleaned[k] = v.trim();
    }
  }
  integrationSecrets.set(provider, cleaned);
}

export function getIntegrationSecret(provider: IntegrationProvider): Record<string, string> {
  return integrationSecrets.get(provider) ?? {};
}

export function clearIntegrationSecret(provider: IntegrationProvider): void {
  integrationSecrets.delete(provider);
}

export function setWebsiteRecoverySecret(websiteId: string, secret: string): void {
  const clean = secret.trim();
  if (clean) {
    websiteRecoverySecrets.set(websiteId, clean);
  }
}

export function getWebsiteRecoverySecret(websiteId: string): string | undefined {
  return websiteRecoverySecrets.get(websiteId);
}

export function clearWebsiteRecoverySecret(websiteId: string): void {
  websiteRecoverySecrets.delete(websiteId);
}

function buildDefaultIntegrations(): IntegrationConfig[] {
  const hasGithubEnv = Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_OWNER && process.env.GITHUB_REPO);
  if (hasGithubEnv) {
    setIntegrationSecret('github', { token: process.env.GITHUB_TOKEN! });
  }
  if (process.env.SENTRY_AUTH_TOKEN) {
    setIntegrationSecret('sentry', { token: process.env.SENTRY_AUTH_TOKEN });
  }
  if (process.env.DATADOG_API_KEY) {
    setIntegrationSecret('datadog', { apiKey: process.env.DATADOG_API_KEY });
  }
  if (process.env.NEW_RELIC_API_KEY) {
    setIntegrationSecret('new_relic', { apiKey: process.env.NEW_RELIC_API_KEY });
  }
  if (process.env.GOOGLE_SAFE_BROWSING_API_KEY) {
    setIntegrationSecret('google_safe_browsing', { apiKey: process.env.GOOGLE_SAFE_BROWSING_API_KEY });
  }
  if (process.env.VIRUSTOTAL_API_KEY) {
    setIntegrationSecret('virustotal', { apiKey: process.env.VIRUSTOTAL_API_KEY });
  }

  return [
    {
      provider: 'github',
      name: 'GitHub',
      category: 'Repository',
      description: 'Inspect repository source files, create isolated repair branches, and prepare verified pull requests.',
      status: hasGithubEnv ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED',
      configured: hasGithubEnv,
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://api.github.com',
      projectOrRepo: hasGithubEnv ? `${process.env.GITHUB_OWNER}/${process.env.GITHUB_REPO}` : '',
      hasSecretSaved: hasGithubEnv,
      setupInstructions: [
        'Create a fine-grained GitHub Personal Access Token with Contents (Read & Write) and Pull Requests permissions.',
        'Enter your owner/repo slug (e.g., acme-corp/storefront-web) and save credentials securely on the server.',
        'Run Test Connection to verify repository access before enabling Auto-Repair branch creation.',
      ],
      requiredFields: [
        { key: 'projectOrRepo', label: 'Repository (owner/repo)', type: 'text', placeholder: 'org-name/web-app', required: true },
        { key: 'token', label: 'Personal Access Token', type: 'password', placeholder: 'ghp_...', required: true },
      ],
    },
    {
      provider: 'sentry',
      name: 'Sentry',
      category: 'Error Tracking',
      description: 'Ingest frontend/backend exceptions, release versions, breadcrumbs, and source-mapped stack traces.',
      status: process.env.SENTRY_AUTH_TOKEN ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED',
      configured: Boolean(process.env.SENTRY_AUTH_TOKEN),
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://sentry.io/api/0',
      projectOrRepo: '',
      hasSecretSaved: Boolean(process.env.SENTRY_AUTH_TOKEN),
      setupInstructions: [
        'Generate a Sentry Auth Token with event:read and project:read scopes.',
        'Provide your organization/project slug (e.g., acme/web-frontend).',
        'Test Connection to validate live Sentry API access.',
      ],
      requiredFields: [
        { key: 'projectOrRepo', label: 'Organization / Project', type: 'text', placeholder: 'acme/web-app', required: true },
        { key: 'token', label: 'Sentry Auth Token', type: 'password', placeholder: 'sntrys_...', required: true },
      ],
    },
    {
      provider: 'datadog',
      name: 'Datadog',
      category: 'Observability',
      description: 'Stream live application logs, APM latency metrics, and host CPU/memory telemetry.',
      status: process.env.DATADOG_API_KEY ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED',
      configured: Boolean(process.env.DATADOG_API_KEY),
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://api.datadoghq.com',
      projectOrRepo: '',
      hasSecretSaved: Boolean(process.env.DATADOG_API_KEY),
      setupInstructions: [
        'Obtain a Datadog API Key and Application Key from Organization Settings.',
        'Select your Datadog API site URL (default https://api.datadoghq.com).',
        'Test Connection to verify API validation.',
      ],
      requiredFields: [
        { key: 'endpointUrl', label: 'Datadog Site URL', type: 'url', placeholder: 'https://api.datadoghq.com', required: true },
        { key: 'apiKey', label: 'DD-API-KEY', type: 'password', placeholder: 'Datadog API key', required: true },
      ],
    },
    {
      provider: 'new_relic',
      name: 'New Relic',
      category: 'Observability',
      description: 'Query NerdGraph APM transactions, database latency, and error traces in real time.',
      status: process.env.NEW_RELIC_API_KEY ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED',
      configured: Boolean(process.env.NEW_RELIC_API_KEY),
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://api.newrelic.com/graphql',
      projectOrRepo: '',
      hasSecretSaved: Boolean(process.env.NEW_RELIC_API_KEY),
      setupInstructions: [
        'Create a New Relic User API key (NRAK-...) under API Keys.',
        'Enter your New Relic Account ID.',
        'Run Test Connection to confirm NerdGraph connectivity.',
      ],
      requiredFields: [
        { key: 'projectOrRepo', label: 'Account ID', type: 'text', placeholder: '1234567', required: true },
        { key: 'apiKey', label: 'User API Key', type: 'password', placeholder: 'NRAK-...', required: true },
      ],
    },
    {
      provider: 'gcp_logging',
      name: 'Google Cloud Logging',
      category: 'Cloud Logging',
      description: 'Collect Cloud Run, GKE, and App Engine structured JSON logs via Cloud Logging sinks or API.',
      status: 'CONFIGURATION_REQUIRED',
      configured: false,
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://logging.googleapis.com/v2',
      projectOrRepo: '',
      hasSecretSaved: false,
      setupInstructions: [
        'Provide your Google Cloud Project ID and an OAuth2 access token with logging.viewer scope (or configure a Pub/Sub push webhook to /api/webhooks/logs).',
        'Click Test Connection to validate access to the Logging API.',
      ],
      requiredFields: [
        { key: 'projectOrRepo', label: 'GCP Project ID', type: 'text', placeholder: 'my-prod-project', required: true },
        { key: 'token', label: 'Access Token', type: 'password', placeholder: 'ya29....', required: true },
      ],
    },
    {
      provider: 'aws_cloudwatch',
      name: 'AWS CloudWatch',
      category: 'Cloud Logging',
      description: 'Pull Lambda, ECS, and API Gateway log groups from AWS CloudWatch Logs.',
      status: 'CONFIGURATION_REQUIRED',
      configured: false,
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://logs.us-east-1.amazonaws.com',
      projectOrRepo: '',
      hasSecretSaved: false,
      setupInstructions: [
        'Configure an AWS CloudWatch Log Group subscription or Lambda forwarder pointing to /api/webhooks/logs.',
        'Or enter your AWS Region / Log Group and IAM credentials for validation.',
      ],
      requiredFields: [
        { key: 'projectOrRepo', label: 'Region / Log Group', type: 'text', placeholder: 'us-east-1:/aws/lambda/web-api', required: true },
        { key: 'apiKey', label: 'IAM Access Key ID', type: 'password', placeholder: 'AKIA...', required: true },
      ],
    },
    {
      provider: 'generic_rest',
      name: 'Generic REST API',
      category: 'Custom',
      description: 'Poll any external HTTPS health check or JSON log endpoint with optional Bearer authentication.',
      status: 'CONFIGURATION_REQUIRED',
      configured: false,
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: '',
      projectOrRepo: '',
      hasSecretSaved: false,
      setupInstructions: [
        'Provide a public HTTPS endpoint URL (loopback and private network addresses are blocked for security).',
        'Optionally attach a Bearer token and click Test Connection to verify HTTP 2xx reachability.',
      ],
      requiredFields: [
        { key: 'endpointUrl', label: 'HTTPS Endpoint URL', type: 'url', placeholder: 'https://status.example.com/health', required: true },
        { key: 'token', label: 'Bearer Token (optional)', type: 'password', placeholder: 'Optional auth token', required: false },
      ],
    },
    {
      provider: 'custom_webhook',
      name: 'Custom Webhook',
      category: 'Custom',
      description: 'Receive real-time HTTP POST log payloads directly at /api/webhooks/logs with optional signature verification.',
      status: 'CONNECTED',
      configured: true,
      monitoringActive: true,
      lastTestedAt: new Date().toISOString(),
      lastError: null,
      endpointUrl: '/api/webhooks/logs',
      projectOrRepo: 'sentinel-webhook-receiver',
      hasSecretSaved: Boolean(process.env.SENTINEL_WEBHOOK_SECRET),
      setupInstructions: [
        'Send POST JSON payloads to /api/webhooks/logs from your website logger, Vercel log drain, or CI pipeline.',
        'Include header X-Sentinel-Signature if SENTINEL_WEBHOOK_SECRET is configured.',
        'Click Test Connection to send a self-check verification ping.',
      ],
      requiredFields: [
        { key: 'projectOrRepo', label: 'Source Label', type: 'text', placeholder: 'prod-web-logger', required: true },
        { key: 'secret', label: 'Webhook Signing Secret (optional)', type: 'password', placeholder: 'whsec_...', required: false },
      ],
    },
    {
      provider: 'google_safe_browsing',
      name: 'Google Safe Browsing',
      category: 'Security Intelligence',
      description: 'Real-time URL reputation lookups for malware, phishing (social engineering), and unwanted software via Safe Browsing API v4.',
      status: process.env.GOOGLE_SAFE_BROWSING_API_KEY ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED',
      configured: Boolean(process.env.GOOGLE_SAFE_BROWSING_API_KEY),
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://safebrowsing.googleapis.com/v4',
      projectOrRepo: 'threatMatches:find',
      hasSecretSaved: Boolean(process.env.GOOGLE_SAFE_BROWSING_API_KEY),
      setupInstructions: [
        'Enable the Safe Browsing API in Google Cloud Console and create an API key restricted to Safe Browsing API.',
        'Save the API key securely on the server (or set GOOGLE_SAFE_BROWSING_API_KEY in Settings > Secrets).',
        'Click Test & Connect to verify live threat intelligence lookups for the Malware Detection Agent.',
      ],
      requiredFields: [
        { key: 'apiKey', label: 'Google Safe Browsing API Key', type: 'password', placeholder: 'AIza...', required: true },
      ],
    },
    {
      provider: 'virustotal',
      name: 'VirusTotal',
      category: 'Security Intelligence',
      description: 'Multi-engine URL threat reputation checks for malware and phishing indicators via VirusTotal API v3.',
      status: process.env.VIRUSTOTAL_API_KEY ? 'DISCONNECTED' : 'CONFIGURATION_REQUIRED',
      configured: Boolean(process.env.VIRUSTOTAL_API_KEY),
      monitoringActive: false,
      lastTestedAt: null,
      lastError: null,
      endpointUrl: 'https://www.virustotal.com/api/v3',
      projectOrRepo: 'urls-reputation',
      hasSecretSaved: Boolean(process.env.VIRUSTOTAL_API_KEY),
      setupInstructions: [
        'Create a VirusTotal account and copy your API key from the API Key profile section.',
        'Save the key securely on the server (or set VIRUSTOTAL_API_KEY in Settings > Secrets).',
        'Click Test & Connect to validate multi-engine URL malware checks.',
      ],
      requiredFields: [
        { key: 'apiKey', label: 'VirusTotal API Key', type: 'password', placeholder: '64-character VirusTotal key', required: true },
      ],
    },
  ];
}

function createDemoDataset(): Omit<PersistedStoreState, 'integrations' | 'settings' | 'hawkeyeConfig'> {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();

  const inc1Id = 'INC-DEMO-1001';
  const inc2Id = 'INC-DEMO-1002';
  const inc3Id = 'INC-DEMO-1003';
  const inc4Id = 'INC-DEMO-1004';

  const fp1 = computeFingerprint('Database Connection Failure', 'Database', 'PostgreSQL connection pool exhausted: timeout waiting for idle client');
  const fp2 = computeFingerprint('JavaScript Runtime Exception', 'Frontend', "TypeError: Cannot read properties of undefined (reading 'subtotal') in CheckoutSummary");
  const fp3 = computeFingerprint('Authentication Failure', 'Authentication', 'HTTP 401 Unauthorized: JWT signature verification failed after key rotation');
  const fp4 = computeFingerprint('Request Timeout', 'API', 'HTTP 504 Gateway Timeout calling /api/v2/inventory/reserve after 30000ms');

  const logs: NormalizedLog[] = [
    {
      id: 'log_demo_01',
      mode: 'DEMO',
      timestamp: hoursAgo(0.4),
      level: 'CRITICAL',
      errorType: 'Database Connection Failure',
      service: 'Database',
      source: 'DEMO Dataset (Postgres Pool)',
      message: 'PostgreSQL connection pool exhausted: timeout waiting for idle client after 5000ms (active=20/20)',
      rawRedacted:
        '2026-12-05T01:24:00Z CRITICAL [db-pool] PostgreSQL connection pool exhausted: timeout waiting for idle client after 5000ms (active=20/20) dsn=postgres://svc:[REDACTED_PASSWORD]@db.internal/orders req_id=req_demo_8821\n  at Pool.connect (/app/src/db/pool.ts:44:15)\n  at createOrder (/app/src/services/orderService.ts:118:22)',
      redactionCount: 1,
      requestId: 'req_demo_8821',
      httpStatus: 503,
      stackTrace:
        'Error: timeout exceeded when trying to connect\n  at Pool.connect (/app/src/db/pool.ts:44:15)\n  at createOrder (/app/src/services/orderService.ts:118:22)\n  at POST /api/orders (/app/src/routes/orders.ts:63:11)',
      fingerprint: fp1,
      incidentId: inc1Id,
      duplicateCount: 14,
    },
    {
      id: 'log_demo_02',
      mode: 'DEMO',
      timestamp: hoursAgo(1.2),
      level: 'HIGH',
      errorType: 'JavaScript Runtime Exception',
      service: 'Frontend',
      source: 'DEMO Dataset (Browser Telemetry)',
      message: "TypeError: Cannot read properties of undefined (reading 'subtotal') in CheckoutSummary.tsx",
      rawRedacted:
        "2026-12-05T00:36:00Z ERROR [web-ui] TypeError: Cannot read properties of undefined (reading 'subtotal') in CheckoutSummary.tsx req_id=req_demo_7740\n  at CheckoutSummary (src/components/CheckoutSummary.tsx:48:27)\n  at renderWithHooks (react-dom.production.min.js:149:18)",
      redactionCount: 0,
      requestId: 'req_demo_7740',
      httpStatus: null,
      stackTrace:
        "TypeError: Cannot read properties of undefined (reading 'subtotal')\n  at CheckoutSummary (src/components/CheckoutSummary.tsx:48:27)\n  at CartPage (src/pages/CartPage.tsx:104:12)",
      fingerprint: fp2,
      incidentId: inc2Id,
      duplicateCount: 9,
    },
    {
      id: 'log_demo_03',
      mode: 'DEMO',
      timestamp: hoursAgo(3.5),
      level: 'HIGH',
      errorType: 'Authentication Failure',
      service: 'Authentication',
      source: 'DEMO Dataset (Auth Gateway)',
      message: 'HTTP 401 Unauthorized: JWT signature verification failed (kid=key-2026-q4 not found in JWKS cache)',
      rawRedacted:
        '2026-12-04T22:18:00Z ERROR [auth-service] HTTP 401 Unauthorized: JWT signature verification failed Authorization: Bearer [REDACTED_TOKEN] req_id=req_demo_6109\n  at verifyAccessToken (/app/src/auth/jwtVerifier.ts:39:11)',
      redactionCount: 1,
      requestId: 'req_demo_6109',
      httpStatus: 401,
      stackTrace:
        'JsonWebTokenError: invalid signature (kid=key-2026-q4 missing from local JWKS cache)\n  at verifyAccessToken (/app/src/auth/jwtVerifier.ts:39:11)\n  at requireAuth (/app/src/middleware/auth.ts:19:18)',
      fingerprint: fp3,
      incidentId: inc3Id,
      duplicateCount: 11,
    },
    {
      id: 'log_demo_04',
      mode: 'DEMO',
      timestamp: hoursAgo(6.0),
      level: 'MEDIUM',
      errorType: 'Request Timeout',
      service: 'API',
      source: 'DEMO Dataset (API Gateway)',
      message: 'HTTP 504 Gateway Timeout calling /api/v2/inventory/reserve after 30000ms',
      rawRedacted:
        '2026-12-04T19:48:00Z WARN [api-gateway] HTTP 504 Gateway Timeout calling /api/v2/inventory/reserve after 30000ms req_id=req_demo_5012',
      redactionCount: 0,
      requestId: 'req_demo_5012',
      httpStatus: 504,
      stackTrace:
        'AbortError: The operation was aborted due to timeout (30000ms)\n  at reserveStock (/app/src/services/inventoryClient.ts:62:9)',
      fingerprint: fp4,
      incidentId: inc4Id,
      duplicateCount: 6,
    },
    {
      id: 'log_demo_05',
      mode: 'DEMO',
      timestamp: hoursAgo(9.0),
      level: 'LOW',
      errorType: 'HTTP 404 Not Found',
      service: 'Server',
      source: 'DEMO Dataset (Nginx Ingress)',
      message: 'HTTP 404 Not Found GET /legacy/sitemap-v1.xml',
      rawRedacted: '2026-12-04T16:48:00Z INFO [nginx] HTTP 404 Not Found GET /legacy/sitemap-v1.xml',
      redactionCount: 0,
      requestId: 'req_demo_4120',
      httpStatus: 404,
      stackTrace: null,
      fingerprint: computeFingerprint('HTTP 404 Not Found', 'Server', 'HTTP 404 Not Found GET /legacy/sitemap-v1.xml'),
      incidentId: inc4Id,
      duplicateCount: 4,
    },
    {
      id: 'log_demo_06',
      mode: 'DEMO',
      timestamp: hoursAgo(14.0),
      level: 'CRITICAL',
      errorType: 'Database Connection Failure',
      service: 'Database',
      source: 'DEMO Dataset (Postgres Pool)',
      message: 'PostgreSQL connection pool exhausted during checkout burst (active=20/20)',
      rawRedacted: '2026-12-04T11:48:00Z CRITICAL [db-pool] PostgreSQL connection pool exhausted during checkout burst',
      redactionCount: 0,
      requestId: 'req_demo_3101',
      httpStatus: 503,
      stackTrace: null,
      fingerprint: fp1,
      incidentId: inc1Id,
      duplicateCount: 5,
    },
  ];

  const demoRun = (
    incidentId: string,
    agent: AgentRunRecord['agent'],
    responsibility: string,
    startedAt: string,
    durationMs: number,
    outputSummary: string
  ): AgentRunRecord => ({
    runId: `run_${crypto.randomBytes(4).toString('hex')}`,
    jobId: `job_${incidentId}`,
    incidentId,
    agent,
    responsibility,
    status: 'COMPLETED',
    startedAt,
    completedAt: new Date(new Date(startedAt).getTime() + durationMs).toISOString(),
    durationMs,
    inputSummary: `Incident ${incidentId} normalized payload`,
    outputSummary,
    error: null,
    retryCount: 0,
  });

  const rep1Id = 'REP-DEMO-2001';
  const rep3Id = 'REP-DEMO-2003';

  const incidents: Incident[] = [
    {
      id: inc1Id,
      mode: 'DEMO',
      fingerprint: fp1,
      title: '[DEMO] PostgreSQL Connection Pool Exhaustion in Order Service',
      errorType: 'Database Connection Failure',
      errorMessage: 'PostgreSQL connection pool exhausted: timeout waiting for idle client after 5000ms (active=20/20)',
      service: 'Database',
      severity: 'CRITICAL',
      status: 'AWAITING_APPROVAL',
      occurrenceCount: 19,
      firstSeenAt: hoursAgo(14.0),
      lastSeenAt: hoursAgo(0.4),
      logIds: ['log_demo_01', 'log_demo_06'],
      stackTrace: logs[0].stackTrace,
      requestIds: ['req_demo_8821', 'req_demo_3101'],
      rca: {
        incidentId: inc1Id,
        errorSummary: 'Order checkout requests time out waiting for idle PostgreSQL connections because all 20 pool slots remain active.',
        severity: 'CRITICAL',
        affectedService: 'Database',
        affectedFiles: ['src/services/orderService.ts', 'src/db/pool.ts'],
        primaryRootCause: 'Database clients acquired in orderService.createOrder are not released in a finally block when transaction validation throws an exception, causing connection pool leakage.',
        suggestedSolution: 'Wrap transaction execution in try/catch/finally so client.release() always runs, and configure statement_timeout + idleTimeoutMillis on the pool.',
        confirmedEvidence: [
          'Log confirms active=20/20 connections with 5000ms acquisition timeout.',
          'Stack trace pinpoints Pool.connect (/app/src/db/pool.ts:44) called by createOrder (/app/src/services/orderService.ts:118).',
          '19 identical occurrences clustered around checkout traffic peaks.',
        ],
        hypotheses: [
          'Early return or thrown error inside createOrder skips client.release().',
          'Connection pool idleTimeoutMillis may be unset or higher than DB wait timeout.',
        ],
        relevantTimestamps: [hoursAgo(14.0), hoursAgo(0.4)],
        alternativeHypotheses: [
          'Slow unindexed lock contention on the orders table holding connections open longer than 5s.',
        ],
        confidenceScore: 91,
        missingInformation: ['Live PostgreSQL pg_stat_activity dump to confirm idle-in-transaction count.'],
        recommendedNextStep: 'Wrap DB client checkout in try/finally with guaranteed client.release() and enforce statement_timeout.',
        analyzedAt: hoursAgo(0.35),
        modelUsed: 'DEMO Seed Analysis (run Analyze to invoke live Gemini)',
      },
      debugging: {
        incidentId: inc1Id,
        originalError: logs[0].message,
        sourceCodeAvailable: true,
        problematicCodeLocation: 'src/services/orderService.ts:118 (createOrder)',
        whyErrorOccurs: 'When payment validation fails mid-transaction, control exits the try block without releasing the checked-out pg PoolClient.',
        proposedFixSummary: 'Add deterministic ROLLBACK on error and release the pooled connection inside a finally block.',
        beforeSnippet: `export async function createOrder(pool: Pool, payload: OrderInput) {
  const client = await pool.connect();
  await client.query('BEGIN');
  const order = await insertOrder(client, payload);
  await validateInventory(client, order.items);
  await client.query('COMMIT');
  client.release();
  return order;
}`,
        suggestedCode: `export async function createOrder(pool: Pool, payload: OrderInput) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const order = await insertOrder(client, payload);
    await validateInventory(client, order.items);
    await client.query('COMMIT');
    return order;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}`,
        debuggingCommands: [
          'SELECT state, count(*) FROM pg_stat_activity GROUP BY state;',
          'npm test -- orderService.test.ts',
        ],
        configurationChanges: [
          'Set DB_POOL_MAX=25 and DB_IDLE_TIMEOUT_MS=10000 in server environment configuration.',
        ],
        possibleSideEffects: ['Failed orders will explicitly roll back immediately instead of idling until session timeout.'],
        verificationChecklist: [
          'Confirm sandbox syntax and static safety checks pass.',
          'Run concurrent failed-validation test to verify pool idle count returns to baseline.',
          'Monitor DB query latency and HTTP 503 rate for 10 minutes post-staging deploy.',
        ],
        expectedResult: 'Zero leaked PostgreSQL connections during validation errors; HTTP 503 errors eliminated.',
        generatedAt: hoursAgo(0.32),
        modelUsed: 'DEMO Seed Debugging (click Generate Fix to invoke live Gemini)',
      },
      repairId: rep1Id,
      similarHistoricalFixes: [],
      agentRuns: [
        demoRun(inc1Id, 'MONITORING_AGENT', 'Collect, normalize, deduplicate, and redact logs', hoursAgo(0.4), 45, 'Redacted 1 database credential; grouped 19 matching events.'),
        demoRun(inc1Id, 'ERROR_DETECTION_AGENT', 'Classify error category and severity', hoursAgo(0.39), 22, 'Classified as CRITICAL Database Connection Failure (HTTP 503).'),
        demoRun(inc1Id, 'HAWKEYE_AGENT', 'Stage 1 (Root Cause Analysis): Identify evidence-backed technical root cause', hoursAgo(0.35), 1420, 'Identified connection leak in createOrder (91% confidence).'),
        demoRun(inc1Id, 'HAWKEYE_AGENT', 'Stage 2 (AI Debugging): Generate minimal verified code fix and checklist', hoursAgo(0.32), 1180, 'Generated try/catch/finally patch for orderService.ts.'),
        demoRun(inc1Id, 'HAWKEYE_AGENT', 'Stage 3 (Auto-Repair): Create recoverable backup and stage isolated patch', hoursAgo(0.315), 210, 'Prepared sandbox patch and backup bkp_demo_orderService_01.'),
        demoRun(inc1Id, 'RECOVERY_VERIFICATION_AGENT', 'Run isolated sandbox safety, syntax, and regression checks', hoursAgo(0.31), 390, 'Sandbox checks passed (4/4); awaiting operator approval.'),
      ],
      createdAt: hoursAgo(14.0),
      updatedAt: hoursAgo(0.3),
    },
    {
      id: inc2Id,
      mode: 'DEMO',
      fingerprint: fp2,
      title: '[DEMO] Unhandled Undefined Pricing Summary in Checkout UI',
      errorType: 'JavaScript Runtime Exception',
      errorMessage: "TypeError: Cannot read properties of undefined (reading 'subtotal') in CheckoutSummary.tsx",
      service: 'Frontend',
      severity: 'HIGH',
      status: 'NEW',
      occurrenceCount: 9,
      firstSeenAt: hoursAgo(1.8),
      lastSeenAt: hoursAgo(1.2),
      logIds: ['log_demo_02'],
      stackTrace: logs[1].stackTrace,
      requestIds: ['req_demo_7740'],
      rca: null,
      debugging: null,
      repairId: null,
      similarHistoricalFixes: [],
      agentRuns: [
        demoRun(inc2Id, 'MONITORING_AGENT', 'Collect, normalize, deduplicate, and redact logs', hoursAgo(1.2), 30, 'Normalized 9 frontend crash events.'),
        demoRun(inc2Id, 'ERROR_DETECTION_AGENT', 'Classify error category and severity', hoursAgo(1.2), 18, 'Classified as HIGH JavaScript Runtime Exception in Frontend.'),
      ],
      createdAt: hoursAgo(1.8),
      updatedAt: hoursAgo(1.2),
    },
    {
      id: inc3Id,
      mode: 'DEMO',
      fingerprint: fp3,
      title: '[DEMO] JWT Verification Failure Following JWKS Key Rotation',
      errorType: 'Authentication Failure',
      errorMessage: 'HTTP 401 Unauthorized: JWT signature verification failed (kid=key-2026-q4 not found in JWKS cache)',
      service: 'Authentication',
      severity: 'HIGH',
      status: 'VERIFIED',
      occurrenceCount: 11,
      firstSeenAt: hoursAgo(4.2),
      lastSeenAt: hoursAgo(3.5),
      logIds: ['log_demo_03'],
      stackTrace: logs[2].stackTrace,
      requestIds: ['req_demo_6109'],
      rca: {
        incidentId: inc3Id,
        errorSummary: 'Authenticated sessions failed with HTTP 401 after identity provider rotated signing keys.',
        severity: 'HIGH',
        affectedService: 'Authentication',
        affectedFiles: ['src/auth/jwtVerifier.ts'],
        primaryRootCause: 'JWKS cache did not refresh on unknown key ID (kid) miss and enforced a static 24-hour TTL.',
        suggestedSolution: 'Trigger a rate-limited JWKS cache refresh whenever an incoming JWT references an unknown kid.',
        confirmedEvidence: [
          'Stack trace explicitly states kid=key-2026-q4 missing from local JWKS cache.',
          'Error rate spiked immediately after key rotation window.',
        ],
        hypotheses: ['Cache-miss refresh fallback was not implemented in jwtVerifier.ts.'],
        relevantTimestamps: [hoursAgo(4.2), hoursAgo(3.5)],
        alternativeHypotheses: ['Outbound firewall blocking JWKS endpoint refresh.'],
        confidenceScore: 95,
        missingInformation: [],
        recommendedNextStep: 'Trigger a rate-limited JWKS cache refresh when an unseen kid arrives.',
        analyzedAt: hoursAgo(3.3),
        modelUsed: 'DEMO Seed Analysis',
      },
      debugging: {
        incidentId: inc3Id,
        originalError: logs[2].message,
        sourceCodeAvailable: true,
        problematicCodeLocation: 'src/auth/jwtVerifier.ts:39 (verifyAccessToken)',
        whyErrorOccurs: 'Local JWKS cache only refreshes on TTL expiry, rejecting newly rotated kid headers for up to 24 hours.',
        proposedFixSummary: 'Add single-flight JWKS refresh with a 60-second cooldown when kid is not found in cache.',
        beforeSnippet: `const key = jwksCache.get(header.kid);
if (!key) throw new Error('Unknown signing key');`,
        suggestedCode: `let key = jwksCache.get(header.kid);
if (!key && canRefreshJwks()) {
  await refreshJwksCache();
  key = jwksCache.get(header.kid);
}
if (!key) throw new Error('Unknown signing key');`,
        debuggingCommands: ['curl -s https://auth.example.com/.well-known/jwks.json | jq .keys[].kid'],
        configurationChanges: ['Add JWKS_REFRESH_COOLDOWN_MS=60000 to prevent refresh floods.'],
        possibleSideEffects: ['One extra JWKS fetch per key rotation event (bounded by 60s cooldown).'],
        verificationChecklist: ['Test unseen valid kid triggers refresh', 'Test forged kid respects cooldown'],
        expectedResult: 'Seamless zero-downtime JWT key rotations.',
        generatedAt: hoursAgo(3.2),
        modelUsed: 'DEMO Seed Debugging',
      },
      repairId: rep3Id,
      similarHistoricalFixes: [],
      agentRuns: [
        demoRun(inc3Id, 'MONITORING_AGENT', 'Collect and redact auth logs', hoursAgo(3.5), 35, 'Redacted Bearer JWT; grouped 11 events.'),
        demoRun(inc3Id, 'ERROR_DETECTION_AGENT', 'Detect 401 authentication failure pattern', hoursAgo(3.45), 24, 'Classified as HIGH Authentication Failure (HTTP 401).'),
        demoRun(inc3Id, 'HAWKEYE_AGENT', 'Stage 1 (Root Cause Analysis): Diagnose 401 spike', hoursAgo(3.3), 1290, 'Confirmed stale JWKS cache missing rotated kid.'),
        demoRun(inc3Id, 'HAWKEYE_AGENT', 'Stage 2 (AI Debugging): Generate cooldown-bounded JWKS refresh fix', hoursAgo(3.2), 980, 'Produced patch for src/auth/jwtVerifier.ts.'),
        demoRun(inc3Id, 'HAWKEYE_AGENT', 'Stage 3 (Auto-Repair): Apply approved fix to staging environment', hoursAgo(3.0), 420, 'Applied approved patch to staging with backup.'),
        demoRun(inc3Id, 'RECOVERY_VERIFICATION_AGENT', 'Verify sandbox tests and post-deploy recovery', hoursAgo(2.95), 310, 'Verified healthy in staging; HTTP 401 rate stabilized at 0.2%.'),
      ],
      createdAt: hoursAgo(4.2),
      updatedAt: hoursAgo(2.9),
    },
    {
      id: inc4Id,
      mode: 'DEMO',
      fingerprint: fp4,
      title: '[DEMO] Inventory API Gateway 504 Timeout Under Load',
      errorType: 'Request Timeout',
      errorMessage: 'HTTP 504 Gateway Timeout calling /api/v2/inventory/reserve after 30000ms',
      service: 'API',
      severity: 'MEDIUM',
      status: 'ROOT_CAUSE_IDENTIFIED',
      occurrenceCount: 10,
      firstSeenAt: hoursAgo(6.0),
      lastSeenAt: hoursAgo(5.8),
      logIds: ['log_demo_04', 'log_demo_05'],
      stackTrace: logs[3].stackTrace,
      requestIds: ['req_demo_5012'],
      rca: {
        incidentId: inc4Id,
        errorSummary: 'Upstream inventory reservation calls exceed the 30-second gateway timeout.',
        severity: 'MEDIUM',
        affectedService: 'API',
        affectedFiles: ['src/clients/inventoryClient.ts'],
        primaryRootCause: 'Inventory client performs synchronous sequential retries without circuit breaking or bounded per-attempt timeout.',
        suggestedSolution: 'Enforce a 5-second per-attempt AbortController timeout with jittered backoff and a circuit breaker.',
        confirmedEvidence: ['Gateway logged AbortError at 30000ms in inventoryClient.ts:62.'],
        hypotheses: ['Upstream stock service latency spike cascaded into 3x retry wait times.'],
        relevantTimestamps: [hoursAgo(6.0)],
        alternativeHypotheses: ['Network packet loss between API gateway and inventory microservice.'],
        confidenceScore: 84,
        missingInformation: ['Upstream inventory service span traces.'],
        recommendedNextStep: 'Configure 5s per-attempt timeout with exponential backoff and circuit breaker.',
        analyzedAt: hoursAgo(5.5),
        modelUsed: 'DEMO Seed Analysis',
      },
      debugging: null,
      repairId: null,
      similarHistoricalFixes: [],
      agentRuns: [
        demoRun(inc4Id, 'MONITORING_AGENT', 'Collect API gateway logs', hoursAgo(6.0), 28, 'Parsed 10 timeout logs.'),
        demoRun(inc4Id, 'ERROR_DETECTION_AGENT', 'Classify 504 request timeout pattern', hoursAgo(5.9), 20, 'Classified as MEDIUM Request Timeout (HTTP 504).'),
        demoRun(inc4Id, 'HAWKEYE_AGENT', 'Stage 1 (Root Cause Analysis): Identify timeout root cause', hoursAgo(5.5), 1150, 'Identified unbounded sequential retries (84% confidence).'),
      ],
      createdAt: hoursAgo(6.0),
      updatedAt: hoursAgo(5.5),
    },
  ];

  const repairs: RepairRecord[] = [
    {
      id: rep1Id,
      incidentId: inc1Id,
      mode: 'DEMO',
      repairMode: 'SANDBOX_AUTO_REPAIR',
      eligible: true,
      eligibilityReason: 'Safe code-level resource cleanup patch; no destructive DB schema or security setting modifications.',
      repositoryConnected: false,
      deploymentConnected: false,
      branchName: null,
      branchUrl: null,
      backupId: 'bkp_demo_orderService_01',
      backupStatus: 'CREATED',
      filesAffected: ['src/services/orderService.ts'],
      originalCodeSnapshot: incidents[0].debugging!.beforeSnippet,
      proposedCode: incidents[0].debugging!.suggestedCode,
      diffPreview: `--- a/src/services/orderService.ts\n+++ b/src/services/orderService.ts\n@@ -116,7 +116,15 @@\n export async function createOrder(pool: Pool, payload: OrderInput) {\n   const client = await pool.connect();\n-  await client.query('BEGIN');\n-  const order = await insertOrder(client, payload);\n-  await validateInventory(client, order.items);\n-  await client.query('COMMIT');\n-  client.release();\n-  return order;\n+  try {\n+    await client.query('BEGIN');\n+    const order = await insertOrder(client, payload);\n+    await validateInventory(client, order.items);\n+    await client.query('COMMIT');\n+    return order;\n+  } catch (error) {\n+    await client.query('ROLLBACK').catch(() => undefined);\n+    throw error;\n+  } finally {\n+    client.release();\n+  }\n }`,
      status: 'AWAITING_APPROVAL',
      testResult: {
        testRunId: 'tst_demo_1001',
        executedAt: hoursAgo(0.31),
        environment: 'ISOLATED_SANDBOX',
        overallStatus: 'PASSED',
        checks: [
          { name: 'TypeScript / ESM Syntax Parse', status: 'PASSED', durationMs: 42, details: 'Transpiled cleanly in isolated sandbox with zero syntax errors.' },
          { name: 'Static Safety & Security Guard', status: 'PASSED', durationMs: 14, details: 'No destructive SQL, shell calls, or auth bypass patterns detected.' },
          { name: 'Resource Cleanup Verification', status: 'PASSED', durationMs: 18, details: 'Confirmed try/finally block releases pooled connection on all exit paths.' },
          { name: 'Original Error Regression Check', status: 'PASSED', durationMs: 24, details: 'Patch directly addresses connection leak identified in stack trace.' },
        ],
        syntaxValid: true,
        buildCheckPassed: true,
        regressionCheckPassed: true,
        comparisonWithOriginalError: 'Eliminates unclosed PoolClient leak on thrown validation exceptions.',
      },
      approvedBy: null,
      approvedAt: null,
      appliedAt: null,
      appliedTarget: null,
      rolledBackAt: null,
      rolledBackBy: null,
      rollbackReason: null,
      repairReport: 'Sandbox verification passed (4/4 checks). Connect GitHub to push a repair branch or approve for staging deployment.',
      workflowSteps: [
        { step: 1, title: 'Receive Proposed Fix', status: 'COMPLETED', timestamp: hoursAgo(0.32), details: 'Received fix from AI Debugging Agent.' },
        { step: 2, title: 'Check Repository Connection', status: 'COMPLETED', timestamp: hoursAgo(0.32), details: 'Running in isolated DEMO sandbox (GitHub not connected).' },
        { step: 3, title: 'Create Isolated Working Copy', status: 'COMPLETED', timestamp: hoursAgo(0.32), details: 'Prepared isolated sandbox copy.' },
        { step: 4, title: 'Save Recoverable Backup', status: 'COMPLETED', timestamp: hoursAgo(0.32), details: 'Saved backup bkp_demo_orderService_01.' },
        { step: 5, title: 'Apply Changes in Sandbox', status: 'COMPLETED', timestamp: hoursAgo(0.31), details: 'Applied patch to src/services/orderService.ts in sandbox.' },
        { step: 6, title: 'Execute Automated Tests', status: 'COMPLETED', timestamp: hoursAgo(0.31), details: '4/4 sandbox checks passed.' },
        { step: 7, title: 'Build & Syntax Checks', status: 'COMPLETED', timestamp: hoursAgo(0.31), details: 'esbuild TypeScript syntax check succeeded.' },
        { step: 8, title: 'Compare Against Original Error', status: 'COMPLETED', timestamp: hoursAgo(0.31), details: 'Verified finally-block cleanup closes leak.' },
        { step: 9, title: 'Generate Repair Report', status: 'COMPLETED', timestamp: hoursAgo(0.31), details: 'Report ready for operator review.' },
        { step: 10, title: 'Human Approval Gate', status: 'IN_PROGRESS', timestamp: null, details: 'Waiting for authorized engineer/admin approval.' },
        { step: 11, title: 'Deploy to Target Environment', status: 'PENDING', timestamp: null, details: 'Pending approval.' },
        { step: 12, title: 'Post-Deployment Verification', status: 'PENDING', timestamp: null, details: 'Pending deployment.' },
        { step: 13, title: 'Rollback Readiness', status: 'PENDING', timestamp: null, details: 'Backup bkp_demo_orderService_01 armed for instant rollback.' },
      ],
      createdAt: hoursAgo(0.32),
      updatedAt: hoursAgo(0.31),
    },
    {
      id: rep3Id,
      incidentId: inc3Id,
      mode: 'DEMO',
      repairMode: 'STAGING_REPAIR',
      eligible: true,
      eligibilityReason: 'Cooldown-bounded JWKS refresh; preserves signature verification strictness.',
      repositoryConnected: false,
      deploymentConnected: false,
      branchName: 'sentinel/fix-inc-demo-1003',
      branchUrl: null,
      backupId: 'bkp_demo_jwtVerifier_03',
      backupStatus: 'CREATED',
      filesAffected: ['src/auth/jwtVerifier.ts'],
      originalCodeSnapshot: incidents[2].debugging!.beforeSnippet,
      proposedCode: incidents[2].debugging!.suggestedCode,
      diffPreview: `--- a/src/auth/jwtVerifier.ts\n+++ b/src/auth/jwtVerifier.ts\n@@ -36,2 +36,7 @@\n-const key = jwksCache.get(header.kid);\n+let key = jwksCache.get(header.kid);\n+if (!key && canRefreshJwks()) {\n+  await refreshJwksCache();\n+  key = jwksCache.get(header.kid);\n+}\n if (!key) throw new Error('Unknown signing key');`,
      status: 'VERIFIED',
      testResult: {
        testRunId: 'tst_demo_1003',
        executedAt: hoursAgo(3.1),
        environment: 'ISOLATED_SANDBOX',
        overallStatus: 'PASSED',
        checks: [
          { name: 'TypeScript / ESM Syntax Parse', status: 'PASSED', durationMs: 38, details: 'Valid TypeScript syntax.' },
          { name: 'Static Safety & Security Guard', status: 'PASSED', durationMs: 12, details: 'Signature check preserved; cooldown prevents DoS.' },
          { name: 'Regression & Edge-Case Check', status: 'PASSED', durationMs: 21, details: 'Unknown kid triggers bounded refresh.' },
        ],
        syntaxValid: true,
        buildCheckPassed: true,
        regressionCheckPassed: true,
        comparisonWithOriginalError: 'HTTP 401 rate dropped from 8.4% to 0.1% after staging verification.',
      },
      approvedBy: 'admin@sentinel-demo',
      approvedAt: hoursAgo(3.05),
      appliedAt: hoursAgo(3.0),
      appliedTarget: 'STAGING',
      rolledBackAt: null,
      rolledBackBy: null,
      rollbackReason: null,
      repairReport: 'Verified in staging. Post-repair error rate stabilized at 0.1%.',
      workflowSteps: Array.from({ length: 13 }, (_, idx) => ({
        step: idx + 1,
        title: [
          'Receive Proposed Fix',
          'Check Repository Connection',
          'Create Isolated Working Copy',
          'Save Recoverable Backup',
          'Apply Changes in Sandbox',
          'Execute Automated Tests',
          'Build & Syntax Checks',
          'Compare Against Original Error',
          'Generate Repair Report',
          'Human Approval Gate',
          'Deploy to Target Environment',
          'Post-Deployment Verification',
          'Rollback Readiness',
        ][idx],
        status: idx < 12 ? 'COMPLETED' : 'SKIPPED',
        timestamp: hoursAgo(3.0),
        details: idx < 12 ? 'Completed and verified in DEMO staging.' : 'Health checks passed; rollback not needed.',
      })),
      createdAt: hoursAgo(3.2),
      updatedAt: hoursAgo(2.9),
    },
  ];

  const performanceSnapshots: PerformanceSnapshot[] = [
    { id: 'perf_d1', mode: 'DEMO', timestamp: hoursAgo(6.0), responseTimeMs: 410, apiLatencyMs: 310, pageLoadTimeMs: 1420, httpErrorRatePct: 3.4, cpuUtilizationPct: 68, memoryUtilizationPct: 72, dbQueryLatencyMs: 165, requestVolumeRpm: 1450, throughputRps: 24, availabilityPct: 99.1, phase: 'BASELINE', source: 'DEMO Telemetry' },
    { id: 'perf_d2', mode: 'DEMO', timestamp: hoursAgo(5.0), responseTimeMs: 465, apiLatencyMs: 360, pageLoadTimeMs: 1510, httpErrorRatePct: 4.8, cpuUtilizationPct: 74, memoryUtilizationPct: 76, dbQueryLatencyMs: 210, requestVolumeRpm: 1620, throughputRps: 27, availabilityPct: 98.7, phase: 'PRE_REPAIR', incidentId: inc3Id, source: 'DEMO Telemetry' },
    { id: 'perf_d3', mode: 'DEMO', timestamp: hoursAgo(4.0), responseTimeMs: 520, apiLatencyMs: 415, pageLoadTimeMs: 1640, httpErrorRatePct: 8.4, cpuUtilizationPct: 78, memoryUtilizationPct: 79, dbQueryLatencyMs: 245, requestVolumeRpm: 1710, throughputRps: 28, availabilityPct: 97.9, phase: 'PRE_REPAIR', incidentId: inc3Id, source: 'DEMO Telemetry' },
    { id: 'perf_d4', mode: 'DEMO', timestamp: hoursAgo(3.0), responseTimeMs: 245, apiLatencyMs: 175, pageLoadTimeMs: 1090, httpErrorRatePct: 0.4, cpuUtilizationPct: 54, memoryUtilizationPct: 63, dbQueryLatencyMs: 88, requestVolumeRpm: 1680, throughputRps: 28, availabilityPct: 99.85, phase: 'POST_REPAIR', incidentId: inc3Id, source: 'DEMO Telemetry' },
    { id: 'perf_d5', mode: 'DEMO', timestamp: hoursAgo(2.0), responseTimeMs: 218, apiLatencyMs: 152, pageLoadTimeMs: 1010, httpErrorRatePct: 0.2, cpuUtilizationPct: 49, memoryUtilizationPct: 61, dbQueryLatencyMs: 74, requestVolumeRpm: 1590, throughputRps: 26, availabilityPct: 99.94, phase: 'POST_REPAIR', incidentId: inc3Id, source: 'DEMO Telemetry' },
    { id: 'perf_d6', mode: 'DEMO', timestamp: hoursAgo(1.0), responseTimeMs: 385, apiLatencyMs: 290, pageLoadTimeMs: 1320, httpErrorRatePct: 2.9, cpuUtilizationPct: 71, memoryUtilizationPct: 75, dbQueryLatencyMs: 295, requestVolumeRpm: 1890, throughputRps: 31, availabilityPct: 99.2, phase: 'PRE_REPAIR', incidentId: inc1Id, source: 'DEMO Telemetry' },
    { id: 'perf_d7', mode: 'DEMO', timestamp: hoursAgo(0.3), responseTimeMs: 448, apiLatencyMs: 345, pageLoadTimeMs: 1460, httpErrorRatePct: 4.1, cpuUtilizationPct: 77, memoryUtilizationPct: 81, dbQueryLatencyMs: 340, requestVolumeRpm: 1940, throughputRps: 32, availabilityPct: 98.8, phase: 'PRE_REPAIR', incidentId: inc1Id, source: 'DEMO Telemetry' },
  ];

  const fixHistory: FixHistoryEntry[] = [
    {
      id: 'HIST-DEMO-3001',
      incidentId: inc3Id,
      repairId: rep3Id,
      mode: 'DEMO',
      errorType: 'Authentication Failure',
      service: 'Authentication',
      originalError: logs[2].message,
      errorTimestamp: hoursAgo(4.2),
      rootCause: 'JWKS cache did not refresh on unknown key ID (kid) miss and enforced a static 24-hour TTL.',
      aiSolution: 'Added cooldown-bounded JWKS refresh in src/auth/jwtVerifier.ts on unseen kid.',
      modifiedFiles: ['src/auth/jwtVerifier.ts'],
      diffPreview: repairs[1].diffPreview,
      repairAction: 'Applied cooldown-guarded JWKS cache refresh to staging',
      agentResponsible: 'RECOVERY_VERIFICATION_AGENT',
      testResult: 'PASSED',
      approvalInfo: 'Approved by admin@sentinel-demo',
      deploymentStatus: 'STAGING',
      rollbackStatus: 'NONE',
      performanceAfterRepair: 'Verified in staging; HTTP 401 rate stabilized at 0.2%',
      finalOutcome: 'VERIFIED',
      agentTimeline: incidents[2].agentRuns,
      createdAt: hoursAgo(3.2),
      updatedAt: hoursAgo(2.9),
    },
    {
      id: 'HIST-DEMO-3002',
      incidentId: inc1Id,
      repairId: rep1Id,
      mode: 'DEMO',
      errorType: 'Database Connection Failure',
      service: 'Database',
      originalError: logs[0].message,
      errorTimestamp: hoursAgo(0.4),
      rootCause: 'Pooled PostgreSQL connections leaked on thrown validation errors in orderService.createOrder.',
      aiSolution: 'Wrapped transaction in try/catch/finally with ROLLBACK and client.release().',
      modifiedFiles: ['src/services/orderService.ts'],
      diffPreview: repairs[0].diffPreview,
      repairAction: 'Sandbox verified patch awaiting operator approval',
      agentResponsible: 'HAWKEYE_AGENT',
      testResult: 'PASSED',
      approvalInfo: 'Pending human approval',
      deploymentStatus: 'SANDBOX',
      rollbackStatus: 'NONE',
      performanceAfterRepair: 'Pending staging deployment verification',
      finalOutcome: 'AWAITING_APPROVAL',
      agentTimeline: incidents[0].agentRuns,
      createdAt: hoursAgo(0.32),
      updatedAt: hoursAgo(0.31),
    },
  ];

  const auditLogs: AuditEvent[] = [
    {
      id: 'aud_demo_01',
      timestamp: hoursAgo(3.05),
      actor: 'admin@sentinel-demo',
      role: 'admin',
      action: 'APPROVE_REPAIR',
      targetId: rep3Id,
      mode: 'DEMO',
      status: 'SUCCESS',
      details: 'Approved JWKS refresh fix for staging deployment after 4/4 sandbox tests passed.',
    },
    {
      id: 'aud_demo_02',
      timestamp: hoursAgo(0.31),
      actor: 'HAWKEYE_AGENT',
      role: 'system',
      action: 'SANDBOX_TEST_PASSED',
      targetId: rep1Id,
      mode: 'DEMO',
      status: 'SUCCESS',
      details: 'Isolated sandbox syntax and safety verification passed for INC-DEMO-1001.',
    },
  ];

  const hawkeyeExecutions: HawkeyeExecutionRecord[] = [
    {
      executionId: 'hawk_demo_01',
      incidentId: inc1Id,
      websiteUrl: null,
      mode: 'DEMO',
      triggerSource: 'HAWKEYE_WORKSPACE',
      actor: 'admin@sentinel-demo',
      overallStatus: 'AWAITING_APPROVAL',
      currentStage: 'AUTO_REPAIR',
      startedAt: hoursAgo(0.36),
      completedAt: hoursAgo(0.31),
      attemptsUsed: 1,
      stages: {
        rootCauseAnalysis: {
          status: 'COMPLETED',
          startedAt: hoursAgo(0.36),
          completedAt: hoursAgo(0.35),
          summary: 'Identified PostgreSQL PoolClient leak in orderService.createOrder (91% confidence).',
          error: null,
        },
        aiDebugging: {
          status: 'COMPLETED',
          startedAt: hoursAgo(0.35),
          completedAt: hoursAgo(0.33),
          summary: 'Generated try/catch/finally patch for src/services/orderService.ts.',
          error: null,
        },
        repairPlanning: {
          status: 'COMPLETED',
          startedAt: hoursAgo(0.33),
          completedAt: hoursAgo(0.32),
          summary: 'Prepared backup bkp_demo_orderService_01 and verified eligibility.',
          error: null,
        },
        autoRepair: {
          status: 'WAITING',
          startedAt: hoursAgo(0.32),
          completedAt: null,
          summary: 'Sandbox checks passed (4/4). Waiting for explicit human approval before staging/prod deploy.',
          error: null,
        },
        recoveryVerification: {
          status: 'PENDING',
          startedAt: null,
          completedAt: null,
          summary: 'Sandbox verification passed; live post-deployment verification pending approval.',
          error: null,
        },
      },
      resultSummary: 'Sandbox patch verified (4/4 checks passed). Ready for operator approval.',
      rollbackRecommended: false,
      repairId: rep1Id,
      error: null,
    },
    {
      executionId: 'hawk_demo_02',
      incidentId: inc3Id,
      websiteUrl: null,
      mode: 'DEMO',
      triggerSource: 'HAWKEYE_WORKSPACE',
      actor: 'admin@sentinel-demo',
      overallStatus: 'COMPLETED',
      currentStage: 'DONE',
      startedAt: hoursAgo(3.35),
      completedAt: hoursAgo(2.95),
      attemptsUsed: 1,
      stages: {
        rootCauseAnalysis: {
          status: 'COMPLETED',
          startedAt: hoursAgo(3.35),
          completedAt: hoursAgo(3.3),
          summary: 'Confirmed stale JWKS cache missing rotated signing key kid=key-2026-q4 (95% confidence).',
          error: null,
        },
        aiDebugging: {
          status: 'COMPLETED',
          startedAt: hoursAgo(3.3),
          completedAt: hoursAgo(3.2),
          summary: 'Generated cooldown-bounded JWKS refresh fix for src/auth/jwtVerifier.ts.',
          error: null,
        },
        repairPlanning: {
          status: 'COMPLETED',
          startedAt: hoursAgo(3.2),
          completedAt: hoursAgo(3.15),
          summary: 'Validated patch integrity and created recoverable backup bkp_demo_jwtVerifier_03.',
          error: null,
        },
        autoRepair: {
          status: 'COMPLETED',
          startedAt: hoursAgo(3.05),
          completedAt: hoursAgo(3.0),
          summary: 'Applied approved patch REP-DEMO-2003 to staging.',
          error: null,
        },
        recoveryVerification: {
          status: 'SUCCESSFUL',
          startedAt: hoursAgo(3.0),
          completedAt: hoursAgo(2.95),
          summary: 'Verified healthy in staging; HTTP 401 rate stabilized at 0.2%.',
          error: null,
        },
      },
      resultSummary: 'JWKS key-rotation crash resolved and verified in staging.',
      rollbackRecommended: false,
      repairId: rep3Id,
      error: null,
    },
  ];

  const debuggerSessions: DebuggerSessionRecord[] = [
    {
      id: 'dbg_demo_web_01',
      mode: 'DEMO',
      platform: 'WEB',
      createdAt: hoursAgo(1.4),
      updatedAt: hoursAgo(1.4),
      status: 'COMPLETED',
      targetLabel: 'checkout-gateway.demo.sentinel',
      websiteUrl: 'https://checkout-gateway.demo.sentinel',
      websiteReport: null,
      androidMetadata: null,
      files: [
        {
          name: 'nginx-upstream-errors.log',
          format: 'LOG',
          sizeBytes: 18420,
          status: 'PARSED',
        },
      ],
      androidSummary: null,
      webSummary: {
        extractedFiles: ['nginx-upstream-errors.log'],
        formatsDetected: ['LOG'],
        totalLinesScanned: 312,
        httpErrorCount: 14,
        consoleErrorCount: 2,
        serverExceptionCount: 5,
        databaseOrNetworkErrorCount: 6,
        redactionCount: 4,
        redactedCategories: ['email', 'ip_address'],
      },
      errors: [
        {
          id: 'err_demo_web_pool',
          title: 'DatabaseError: PostgreSQL connection pool exhausted on checkout-service',
          category: 'Database / Storage',
          severity: 'CRITICAL',
          exceptionType: 'DatabasePoolExhausted',
          message: 'FATAL: remaining connection slots are reserved for non-replication superuser connections',
          stackTrace:
            'DatabasePoolExhausted: timeout acquiring client from pool (max=20, waiting=48)\n    at Pool.connect (src/db/pool.ts:64:15)\n    at createOrder (src/services/checkoutService.ts:118:22)',
          processName: 'checkout-service',
          packageName: null,
          pid: '4120',
          timestamp: hoursAgo(1.45),
          sourceFile: 'nginx-upstream-errors.log',
          lineNumber: 87,
          occurrences: 14,
        },
      ],
      rca: {
        summary: 'Checkout requests fail with HTTP 502/504 after database connection pool exhaustion under concurrent cart load.',
        primaryRootCause: 'Long-running checkout transactions hold PostgreSQL pool connections open without a statement timeout or pool release in error paths.',
        severity: 'CRITICAL',
        confidenceScore: 91,
        affectedComponent: 'Database / checkout-service',
        evidenceLines: [
          'FATAL: remaining connection slots are reserved for non-replication superuser connections',
          'at createOrder (src/services/checkoutService.ts:118:22)',
        ],
        likelyFailureChain: [
          'Traffic spike opens concurrent checkout transactions',
          'Missing finally { client.release() } leaks connections on validation rejection',
          'Pool saturates at max=20 causing upstream 502/504 errors',
        ],
        stepByStepFix: [
          'Wrap pool client acquisition in try/finally to guarantee client.release() on every exit path.',
          'Configure statement_timeout (e.g., 5000ms) and connectionTimeoutMillis (3000ms) on the PostgreSQL pool.',
          'Route read-only order status queries through a read replica or PgBouncer transaction pooling.',
        ],
        codeOrConfigRecommendation:
          'const client = await pool.connect();\ntry {\n  await client.query("SET LOCAL statement_timeout = 5000");\n  // checkout transaction\n} finally {\n  client.release();\n}',
        verificationChecklist: [
          'Verify active PostgreSQL connections stay below 60% of max_connections during load test.',
          'Confirm HTTP 502/504 error rate drops below 0.1% in Live Monitoring.',
        ],
        privacyAndScopeNote:
          '4 sensitive fields (email, ip_address) were redacted automatically before AI root cause analysis.',
        modelUsed: 'demo-seed',
        analyzedAt: hoursAgo(1.4),
      },
      linkedIncidentIds: [inc1Id],
      learningRecommendation: null,
      redactionCount: 4,
      redactedCategories: ['email', 'ip_address'],
    },
    {
      id: 'dbg_demo_android_01',
      mode: 'DEMO',
      platform: 'ANDROID',
      createdAt: hoursAgo(2.2),
      updatedAt: hoursAgo(2.2),
      status: 'COMPLETED',
      targetLabel: 'com.sentinel.shopmobile (OPPO CPH2449)',
      websiteUrl: null,
      websiteReport: null,
      androidMetadata: {
        appName: 'ShopMobile',
        packageName: 'com.sentinel.shopmobile',
        deviceModel: 'OPPO CPH2449',
        androidVersion: '14',
        issueDescription: 'App freezes for 6 seconds and crashes when opening order history after Play Store update.',
      },
      files: [
        {
          name: 'bugreport-CPH2449-2026-demo.zip',
          format: 'ZIP',
          sizeBytes: 284900,
          extractedFilesCount: 3,
          status: 'PARSED',
        },
      ],
      androidSummary: {
        deviceModel: 'OPPO CPH2449',
        manufacturer: 'OPPO',
        androidVersion: '14',
        sdkLevel: '34',
        buildFingerprint: 'OPPO/CPH2449/OP594DL1:14/UKQ1.230924.001/S.189a:user/release-keys',
        detectedPackages: ['com.sentinel.shopmobile'],
        extractedFiles: [
          'bugreport-CPH2449-2026-demo.zip -> bugreport-CPH2449.txt',
          'bugreport-CPH2449-2026-demo.zip -> FS/data/anr/anr_2026-12-05',
        ],
        skippedEntriesCount: 11,
        totalLogLinesScanned: 1840,
        fatalCrashCount: 2,
        anrCount: 1,
        oomCount: 0,
        nativeCrashCount: 0,
        networkOrPermissionErrorCount: 1,
        redactionCount: 6,
        redactedCategories: ['device_identifier', 'ip_address', 'email'],
      },
      webSummary: null,
      errors: [
        {
          id: 'err_demo_android_anr',
          title: 'ANR (Application Not Responding) in com.sentinel.shopmobile',
          category: 'ANR (Application Not Responding)',
          severity: 'CRITICAL',
          exceptionType: 'ANRTimeout',
          message: 'Input dispatching timed out (OrderHistoryActivity main thread blocked on SQLite read)',
          stackTrace:
            'ANR in com.sentinel.shopmobile (com.sentinel.shopmobile/.ui.OrderHistoryActivity)\nReason: Input dispatching timed out\n"main" prio=5 tid=1 Blocked\n  at android.database.sqlite.SQLiteConnection.nativeExecuteForCursorWindow(Native Method)\n  at com.sentinel.shopmobile.data.OrderDao.loadAllOrdersSync(OrderDao.kt:72)',
          processName: 'com.sentinel.shopmobile',
          packageName: 'com.sentinel.shopmobile',
          pid: '21409',
          timestamp: hoursAgo(2.25),
          sourceFile: 'bugreport-CPH2449-2026-demo.zip -> FS/data/anr/anr_2026-12-05',
          lineNumber: 14,
          occurrences: 1,
        },
        {
          id: 'err_demo_android_npe',
          title: 'NullPointerException in com.sentinel.shopmobile',
          category: 'Crash / Fatal Exception',
          severity: 'CRITICAL',
          exceptionType: 'NullPointerException',
          message: 'java.lang.NullPointerException: Attempt to invoke virtual method on null OrderAdapter',
          stackTrace:
            'FATAL EXCEPTION: main\nProcess: com.sentinel.shopmobile, PID: 21409\njava.lang.NullPointerException: Attempt to invoke virtual method on null OrderAdapter\n  at com.sentinel.shopmobile.ui.OrderHistoryActivity.onResume(OrderHistoryActivity.kt:142)',
          processName: 'com.sentinel.shopmobile',
          packageName: 'com.sentinel.shopmobile',
          pid: '21409',
          timestamp: hoursAgo(2.22),
          sourceFile: 'bugreport-CPH2449-2026-demo.zip -> bugreport-CPH2449.txt',
          lineNumber: 612,
          occurrences: 2,
        },
      ],
      rca: {
        summary: 'Synchronous SQLite disk query on the Android UI thread triggers an ANR freeze followed by a lifecycle NullPointerException in OrderHistoryActivity.',
        primaryRootCause: 'OrderDao.loadAllOrdersSync executes on the main thread during onCreate/onResume, blocking input dispatch past 5 seconds and leaving OrderAdapter uninitialized on process recreation.',
        severity: 'CRITICAL',
        confidenceScore: 93,
        affectedComponent: 'com.sentinel.shopmobile (.ui.OrderHistoryActivity)',
        evidenceLines: [
          'ANR in com.sentinel.shopmobile: Input dispatching timed out',
          'at com.sentinel.shopmobile.data.OrderDao.loadAllOrdersSync(OrderDao.kt:72)',
          'at com.sentinel.shopmobile.ui.OrderHistoryActivity.onResume(OrderHistoryActivity.kt:142)',
        ],
        likelyFailureChain: [
          'User opens OrderHistoryActivity with large local order cache',
          'Main thread blocks inside nativeExecuteForCursorWindow (>5s) triggering ANR',
          'Lifecycle resume runs before adapter initialization completes, throwing NullPointerException',
        ],
        stepByStepFix: [
          'Convert OrderDao.loadAllOrdersSync into a suspend / Flow query executed on Dispatchers.IO via lifecycleScope.',
          'Initialize OrderAdapter lazily or in onCreate before any observer callbacks trigger in onResume.',
          'Add pagination (LIMIT/OFFSET or Paging 3) to avoid loading full order history into memory at once.',
        ],
        codeOrConfigRecommendation:
          'lifecycleScope.launch {\n  val orders = withContext(Dispatchers.IO) { orderDao.loadRecentOrders(limit = 50) }\n  orderAdapter.submitList(orders)\n}',
        verificationChecklist: [
          'Enable StrictMode ThreadPolicy.detectDiskReads() in debug builds and confirm zero violations.',
          'Test Activity recreation ("Don\'t keep activities" in Developer Options) across Android 14 devices.',
        ],
        privacyAndScopeNote:
          '6 sensitive fields (device identifiers, IP addresses, emails) were redacted automatically prior to AI analysis.',
        modelUsed: 'demo-seed',
        analyzedAt: hoursAgo(2.2),
      },
      linkedIncidentIds: [inc2Id],
      learningRecommendation: null,
      redactionCount: 6,
      redactedCategories: ['device_identifier', 'ip_address', 'email'],
    },
  ];

  return {
    logs,
    incidents,
    repairs,
    performanceSnapshots,
    fixHistory,
    auditLogs,
    websiteScans: [],
    authorizedWebsites: [],
    hawkeyeExecutions,
    debuggerSessions,
  };
}

class SentinelStore {
  private state: PersistedStoreState;

  constructor() {
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedStoreState {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedStoreState;
        if (parsed && Array.isArray(parsed.incidents) && Array.isArray(parsed.integrations)) {
          const allowedAgents = new Set<string>(ACTIVE_AGENT_NAMES);
          const mapLegacyAgent = (rawAgent: string): string => {
            if (rawAgent === 'LOG_COLLECTION_AGENT') return 'MONITORING_AGENT';
            if (
              rawAgent === 'ROOT_CAUSE_ANALYSIS_AGENT' ||
              rawAgent === 'AI_DEBUGGING_AGENT' ||
              rawAgent === 'AUTO_REPAIR_AGENT'
            ) {
              return 'HAWKEYE_AGENT';
            }
            return rawAgent;
          };
          const normalizeAgentRuns = (runs: AgentRunRecord[] | undefined): AgentRunRecord[] => {
            if (!Array.isArray(runs)) return [];
            const sanitized: AgentRunRecord[] = [];
            for (const run of runs) {
              const mapped = mapLegacyAgent(String(run.agent));
              if (allowedAgents.has(mapped)) {
                sanitized.push({ ...run, agent: mapped as AgentName });
              }
            }
            return sanitized;
          };

          // Recover any interrupted ANALYZING/TESTING jobs and normalize consolidated HAWKEYE runs
          for (const inc of parsed.incidents) {
            if (inc.status === 'ANALYZING') {
              inc.status = inc.rca ? 'ROOT_CAUSE_IDENTIFIED' : 'NEEDS_MORE_INFORMATION';
            } else if (inc.status === 'TESTING') {
              inc.status = 'TEST_FAILED';
            }
            if ('explanation' in (inc as unknown as Record<string, unknown>)) {
              delete (inc as unknown as Record<string, unknown>).explanation;
            }
            inc.agentRuns = normalizeAgentRuns(inc.agentRuns);
          }
          if (Array.isArray(parsed.fixHistory)) {
            for (const entry of parsed.fixHistory) {
              entry.agentTimeline = normalizeAgentRuns(entry.agentTimeline);
              const mappedResp = mapLegacyAgent(String(entry.agentResponsible));
              entry.agentResponsible = allowedAgents.has(mappedResp) ? mappedResp : 'HAWKEYE_AGENT';
            }
          }
          if (Array.isArray(parsed.repairs)) {
            for (const rep of parsed.repairs) {
              if (rep.status === 'TESTING') {
                rep.status = rep.testResult?.overallStatus === 'PASSED' ? 'AWAITING_APPROVAL' : 'PROPOSED';
              }
            }
          }
          // Ensure newly added default integrations (Safe Browsing, VirusTotal) are present
          const defaults = buildDefaultIntegrations();
          const existingProviders = new Set(parsed.integrations.map((i) => i.provider));
          for (const def of defaults) {
            if (!existingProviders.has(def.provider)) {
              parsed.integrations.push(def);
            }
          }
          if (!Array.isArray(parsed.websiteScans)) {
            parsed.websiteScans = [];
          }
          if (!Array.isArray(parsed.authorizedWebsites)) {
            parsed.authorizedWebsites = [];
          }
          if (!parsed.hawkeyeConfig || typeof parsed.hawkeyeConfig.enabled !== 'boolean') {
            parsed.hawkeyeConfig = buildDefaultHawkeyeConfig();
          }
          if (!Array.isArray(parsed.hawkeyeExecutions)) {
            parsed.hawkeyeExecutions = createDemoDataset().hawkeyeExecutions;
          } else {
            // Recover any previously running execution interrupted by server restart
            for (const exec of parsed.hawkeyeExecutions) {
              if (exec.overallStatus === 'RUNNING') {
                exec.overallStatus = 'CANCELLED';
                exec.completedAt = exec.completedAt ?? new Date().toISOString();
                exec.error = exec.error ?? 'Interrupted by server restart.';
              }
            }
          }
          if (!Array.isArray(parsed.debuggerSessions)) {
            parsed.debuggerSessions = createDemoDataset().debuggerSessions;
          }
          return parsed;
        }
      }
    } catch {
      // Fall back to fresh initialized state
    }

    const demo = createDemoDataset();
    const initial: PersistedStoreState = {
      ...demo,
      integrations: buildDefaultIntegrations(),
      hawkeyeConfig: buildDefaultHawkeyeConfig(),
      settings: {
        operatingMode: 'DEMO',
        defaultRepairMode: 'SANDBOX_AUTO_REPAIR',
        retentionMaxLogs: 2000,
        retentionMaxIncidents: 500,
        autoRollbackOnHealthFail: true,
        monitoringActive: true,
      },
    };
    this.persist(initial);
    return initial;
  }

  private persist(stateToSave: PersistedStoreState = this.state): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      // Enforce retention bounds
      if (stateToSave.logs.length > stateToSave.settings.retentionMaxLogs) {
        stateToSave.logs = stateToSave.logs.slice(0, stateToSave.settings.retentionMaxLogs);
      }
      if (stateToSave.incidents.length > stateToSave.settings.retentionMaxIncidents) {
        stateToSave.incidents = stateToSave.incidents.slice(0, stateToSave.settings.retentionMaxIncidents);
      }
      if (stateToSave.auditLogs.length > 1000) {
        stateToSave.auditLogs = stateToSave.auditLogs.slice(0, 1000);
      }
      if (stateToSave.websiteScans.length > 200) {
        stateToSave.websiteScans = stateToSave.websiteScans.slice(0, 200);
      }
      if (stateToSave.hawkeyeExecutions.length > 100) {
        stateToSave.hawkeyeExecutions = stateToSave.hawkeyeExecutions.slice(0, 100);
      }
      if (stateToSave.debuggerSessions.length > 100) {
        stateToSave.debuggerSessions = stateToSave.debuggerSessions.slice(0, 100);
      }
      fs.writeFileSync(STORE_PATH, JSON.stringify(stateToSave, null, 2), 'utf-8');
    } catch {
      // Non-fatal in read-only containers
    }
  }

  public getState(): PersistedStoreState {
    return this.state;
  }

  public save(): void {
    this.persist();
  }

  public addAudit(event: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent {
    const record: AuditEvent = {
      id: `aud_${crypto.randomBytes(5).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...event,
    };
    this.state.auditLogs.unshift(record);
    this.persist();
    return record;
  }

  public resetDemoData(): void {
    const demo = createDemoDataset();
    // Keep LIVE data untouched, replace DEMO data cleanly
    this.state.logs = [...demo.logs, ...this.state.logs.filter((l) => l.mode === 'LIVE')];
    this.state.incidents = [...demo.incidents, ...this.state.incidents.filter((i) => i.mode === 'LIVE')];
    this.state.repairs = [...demo.repairs, ...this.state.repairs.filter((r) => r.mode === 'LIVE')];
    this.state.performanceSnapshots = [
      ...demo.performanceSnapshots,
      ...this.state.performanceSnapshots.filter((s) => s.mode === 'LIVE'),
    ];
    this.state.fixHistory = [...demo.fixHistory, ...this.state.fixHistory.filter((f) => f.mode === 'LIVE')];
    this.state.auditLogs = [...demo.auditLogs, ...this.state.auditLogs.filter((a) => a.mode === 'LIVE')];
    this.state.hawkeyeExecutions = [
      ...demo.hawkeyeExecutions,
      ...this.state.hawkeyeExecutions.filter((e) => e.mode === 'LIVE'),
    ];
    this.state.debuggerSessions = [
      ...demo.debuggerSessions,
      ...this.state.debuggerSessions.filter((s) => s.mode === 'LIVE'),
    ];
    this.persist();
  }
}

export const sentinelStore = new SentinelStore();
