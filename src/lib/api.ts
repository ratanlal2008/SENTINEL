import { auth } from '../firebase';
import type {
  AdaptiveRecommendation,
  AgentFeedbackRecord,
  AndroidAppMetadata,
  AuditEvent,
  AuthorizedRecoveryOperation,
  AuthorizedWebsiteConfig,
  DashboardCharts,
  DashboardMetrics,
  DebuggerSessionRecord,
  DebuggingOutput,
  FixHistoryEntry,
  HawkeyeConfig,
  HawkeyeExecutionRecord,
  HawkeyeStatusSnapshot,
  HealthIndicatorsSnapshot,
  Incident,
  IncidentComparisonPayload,
  IncidentMemoryRecord,
  IntegrationConfig,
  IntegrationProvider,
  LearningAgentConfig,
  LearningAgentDashboardSnapshot,
  NormalizedLog,
  OperatingMode,
  RealTimePredictionSnapshot,
  RecoveryAttemptRecord,
  RecoveryEffectivenessRecord,
  RepairMode,
  RepairRecord,
  RootCauseAnalysisOutput,
  SandboxTestResult,
  Severity,
  SqliteBackupSummary,
  WebsiteInvestigationReport,
} from '../shared/types';

export interface SentinelSettingsDto {
  operatingMode: OperatingMode;
  defaultRepairMode: RepairMode;
  retentionMaxLogs: number;
  retentionMaxIncidents: number;
  autoRollbackOnHealthFail: boolean;
  monitoringActive: boolean;
}

export interface ApiClientContext {
  demoRole: 'admin' | 'engineer' | 'viewer';
  actorLabel: string;
}

let apiContext: ApiClientContext = {
  demoRole: 'admin',
  actorLabel: 'operator@sentinel',
};

export function setApiClientContext(next: Partial<ApiClientContext>): void {
  apiContext = { ...apiContext, ...next };
}

async function buildHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Sentinel-Role': apiContext.demoRole,
    'X-Sentinel-Actor': apiContext.actorLabel,
    ...extra,
  };
  try {
    const user = auth.currentUser;
    if (user) {
      const idToken = await user.getIdToken();
      headers.Authorization = `Bearer ${idToken}`;
    }
  } catch {
    // Continue without Bearer token if auth is not active
  }
  return headers;
}

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const AI_AGENT_TIMEOUT_MS = 95_000;
const PIPELINE_TIMEOUT_MS = 180_000;

async function requestJson<T>(url: string, init?: RequestOptions): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const timeoutMs = init?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = init?.retries ?? (method === 'GET' ? 2 : 0);
  const headers = await buildHeaders(init?.headers as Record<string, string> | undefined);

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const text = await res.text();
      let data: unknown = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text };
      }

      if (!res.ok) {
        const msg =
          typeof data === 'object' && data !== null && 'error' in data && String((data as { error: unknown }).error).trim()
            ? String((data as { error: unknown }).error)
            : `Request failed with HTTP ${res.status}`;
        const retryableStatus = res.status === 502 || res.status === 503 || res.status === 504 || res.status === 429;
        if (retryableStatus && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
          continue;
        }
        throw new Error(msg);
      }

      return data as T;
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const errorObj = isAbort
        ? new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s. Please check server logs and retry.`)
        : err instanceof Error
          ? err
          : new Error(String(err));
      lastError = errorObj;

      const isTransientNetwork =
        isAbort ||
        errorObj.message.includes('Failed to fetch') ||
        errorObj.message.includes('NetworkError');
      if (isTransientNetwork && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        continue;
      }
      throw errorObj;
    } finally {
      window.clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Request failed unexpectedly');
}

export const sentinelApi = {
  health(checkGemini = false) {
    return requestJson<{
      status: string;
      model: string;
      geminiConfigured: boolean;
      geminiCheck: { ok: boolean; latencyMs: number; error?: string } | null;
      operatingMode: OperatingMode;
      monitoringActive: boolean;
      sseClients: number;
      timestamp: string;
    }>(`/api/health${checkGemini ? '?checkGemini=true' : ''}`, {
      timeoutMs: checkGemini ? 30_000 : DEFAULT_TIMEOUT_MS,
    });
  },

  dashboard(mode: OperatingMode, timeframe: 'hour' | 'day' | 'week' | 'month') {
    return requestJson<{
      metrics: DashboardMetrics;
      charts: DashboardCharts;
      recentIncidents: Incident[];
      monitoringActive: boolean;
      connectedSources: number;
      totalSources: number;
    }>(`/api/dashboard?mode=${mode}&timeframe=${timeframe}`);
  },

  getLogs(params: {
    mode: OperatingMode;
    search?: string;
    severity?: string;
    service?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    const qs = new URLSearchParams({ mode: params.mode });
    if (params.search) qs.set('search', params.search);
    if (params.severity && params.severity !== 'ALL') qs.set('severity', params.severity);
    if (params.service && params.service !== 'ALL') qs.set('service', params.service);
    if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
    if (params.dateTo) qs.set('dateTo', params.dateTo);
    return requestJson<{
      items: Array<NormalizedLog & { incidentStatus: Incident['status'] }>;
      total: number;
    }>(`/api/logs?${qs.toString()}`);
  },

  ingestLogs(payload: {
    content: string;
    format?: 'auto' | 'log' | 'txt' | 'json' | 'jsonl' | 'csv';
    source?: string;
    mode: OperatingMode;
  }) {
    return requestJson<{
      ingestedLogs: NormalizedLog[];
      createdIncidents: Incident[];
      updatedIncidents: Incident[];
      redactionsTotal: number;
      duplicatesGrouped: number;
    }>('/api/logs/ingest', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  sendWebhookTest(mode: OperatingMode, payload: Record<string, unknown>) {
    return requestJson<{
      received: boolean;
      ingestedLogs: NormalizedLog[];
      createdIncidents: Incident[];
    }>(`/api/webhooks/logs?mode=${mode}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getIncidents(mode: OperatingMode) {
    return requestJson<{ items: Incident[]; total: number }>(`/api/incidents?mode=${mode}`);
  },

  getIncidentDetail(id: string) {
    return requestJson<{
      incident: Incident;
      relatedLogs: NormalizedLog[];
      repair: RepairRecord | null;
      diagnosticStages: Array<{ key: string; label: string; status: 'COMPLETED' | 'ACTIVE' | 'FAILED' | 'PENDING' }>;
    }>(`/api/incidents/${encodeURIComponent(id)}`);
  },

  analyzeIncident(id: string) {
    return requestJson<{
      incident: Incident;
      rca: RootCauseAnalysisOutput;
      toolCallsExecuted: string[];
    }>(`/api/incidents/${encodeURIComponent(id)}/analyze`, {
      method: 'POST',
      timeoutMs: AI_AGENT_TIMEOUT_MS,
    });
  },

  generateFix(id: string) {
    return requestJson<{
      incident: Incident;
      debugging: DebuggingOutput;
      repair: RepairRecord;
    }>(`/api/incidents/${encodeURIComponent(id)}/generate-fix`, {
      method: 'POST',
      timeoutMs: AI_AGENT_TIMEOUT_MS,
    });
  },

  runFullPipeline(id: string) {
    return requestJson<{
      incident: Incident;
      repair: RepairRecord;
    }>(`/api/incidents/${encodeURIComponent(id)}/run-pipeline`, {
      method: 'POST',
      timeoutMs: PIPELINE_TIMEOUT_MS,
    });
  },

  getFixes(mode: OperatingMode) {
    return requestJson<{ items: RepairRecord[]; total: number }>(`/api/fixes?mode=${mode}`);
  },

  createBranch(repairId: string) {
    return requestJson<{ repair: RepairRecord; githubCreated: boolean; message: string }>(
      `/api/fixes/${encodeURIComponent(repairId)}/branch`,
      { method: 'POST' }
    );
  },

  runTests(repairId: string) {
    return requestJson<{ repair: RepairRecord; testResult: SandboxTestResult }>(
      `/api/fixes/${encodeURIComponent(repairId)}/test`,
      { method: 'POST' }
    );
  },

  approveFix(repairId: string) {
    return requestJson<{ repair: RepairRecord }>(
      `/api/fixes/${encodeURIComponent(repairId)}/approve`,
      { method: 'POST' }
    );
  },

  applyFix(repairId: string, target: 'SANDBOX' | 'STAGING' | 'PRODUCTION', explicitConfirmation: boolean) {
    return requestJson<{ repair: RepairRecord; incident: Incident; message: string }>(
      `/api/fixes/${encodeURIComponent(repairId)}/apply`,
      {
        method: 'POST',
        body: JSON.stringify({ target, explicitConfirmation }),
      }
    );
  },

  rollbackFix(repairId: string, reason: string) {
    return requestJson<{ repair: RepairRecord; incident: Incident }>(
      `/api/fixes/${encodeURIComponent(repairId)}/rollback`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    );
  },

  getHistory(params: { mode: OperatingMode; search?: string; outcome?: string; service?: string }) {
    const qs = new URLSearchParams({ mode: params.mode });
    if (params.search) qs.set('search', params.search);
    if (params.outcome && params.outcome !== 'ALL') qs.set('outcome', params.outcome);
    if (params.service && params.service !== 'ALL') qs.set('service', params.service);
    return requestJson<{ items: FixHistoryEntry[]; total: number }>(`/api/history?${qs.toString()}`);
  },

  getIntegrations() {
    return requestJson<{ items: IntegrationConfig[] }>('/api/integrations');
  },

  configureIntegration(
    provider: IntegrationProvider,
    payload: { endpointUrl?: string; projectOrRepo?: string; secrets?: Record<string, string> }
  ) {
    return requestJson<{ integration: IntegrationConfig }>(
      `/api/integrations/${encodeURIComponent(provider)}/configure`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  testIntegration(provider: IntegrationProvider) {
    return requestJson<{
      ok: boolean;
      status: IntegrationConfig['status'];
      message: string;
      integration: IntegrationConfig;
    }>(`/api/integrations/${encodeURIComponent(provider)}/test`, { method: 'POST' });
  },

  disconnectIntegration(provider: IntegrationProvider, clearSecrets = false) {
    return requestJson<{ integration: IntegrationConfig }>(
      `/api/integrations/${encodeURIComponent(provider)}/disconnect`,
      {
        method: 'POST',
        body: JSON.stringify({ clearSecrets }),
      }
    );
  },

  startMonitoring(mode: OperatingMode) {
    return requestJson<{ monitoringActive: boolean; connectedSources: string[] }>(
      `/api/monitoring/start?mode=${mode}`,
      { method: 'POST' }
    );
  },

  stopMonitoring(mode: OperatingMode) {
    return requestJson<{ monitoringActive: boolean }>(
      `/api/monitoring/stop?mode=${mode}`,
      { method: 'POST' }
    );
  },

  getSettings() {
    return requestJson<{
      settings: SentinelSettingsDto;
      geminiConfigured: boolean;
      model: string;
      apiBaseUrl: string;
    }>('/api/settings');
  },

  updateSettings(patch: Partial<SentinelSettingsDto>) {
    return requestJson<{ settings: SentinelSettingsDto }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  resetDemoData() {
    return requestJson<{ reset: boolean }>('/api/demo/reset', { method: 'POST' });
  },

  getAuditLogs(mode: OperatingMode) {
    return requestJson<{ items: AuditEvent[]; total: number }>(`/api/audit?mode=${mode}`);
  },

  // -------------------------------------------------------------------------
  // Website URL Analysis & Authorized Crash Recovery APIs
  // -------------------------------------------------------------------------
  scanWebsiteUrl(url: string, mode: OperatingMode) {
    return requestJson<{ report: WebsiteInvestigationReport }>('/api/url-analysis/scan', {
      method: 'POST',
      body: JSON.stringify({ url, mode }),
      timeoutMs: AI_AGENT_TIMEOUT_MS,
    });
  },

  getWebsiteScanHistory(params: { mode?: OperatingMode; search?: string; status?: string }) {
    const qs = new URLSearchParams();
    if (params.mode) qs.set('mode', params.mode);
    if (params.search) qs.set('search', params.search);
    if (params.status && params.status !== 'ALL') qs.set('status', params.status);
    return requestJson<{ items: WebsiteInvestigationReport[]; total: number }>(
      `/api/url-analysis/history?${qs.toString()}`
    );
  },

  getWebsiteScanDetail(scanId: string) {
    return requestJson<{ report: WebsiteInvestigationReport }>(
      `/api/url-analysis/scans/${encodeURIComponent(scanId)}`
    );
  },

  compareWebsiteScans(scanA: string, scanB: string) {
    const qs = new URLSearchParams({ scanA, scanB });
    return requestJson<{
      previous: WebsiteInvestigationReport;
      current: WebsiteInvestigationReport;
      diff: {
        statusChanged: boolean;
        statusTransition: string;
        httpStatusTransition: string;
        latencyDeltaMs: number;
        malwareFindingsDelta: number;
        spamFindingsDelta: number;
        summary: string;
      };
    }>(`/api/url-analysis/compare?${qs.toString()}`);
  },

  getAuthorizedWebsites(mode?: OperatingMode) {
    const qs = mode ? `?mode=${mode}` : '';
    return requestJson<{ items: AuthorizedWebsiteConfig[]; total: number }>(`/api/authorized-websites${qs}`);
  },

  registerAuthorizedWebsite(payload: {
    url: string;
    mode: OperatingMode;
    verificationMethod?: 'DNS_TXT' | 'HTTP_WELL_KNOWN' | 'INFRA_INTEGRATION';
    targetInfrastructure?: string;
    recoveryEndpointUrl?: string;
    rollbackEndpointUrl?: string;
    recoverySecret?: string;
    allowedOperations?: AuthorizedRecoveryOperation[];
    autoRepairEnabled?: boolean;
    monitoringIntervalSec?: number;
  }) {
    return requestJson<{ website: AuthorizedWebsiteConfig; verificationInstructions: string }>(
      '/api/authorized-websites',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  verifyAuthorizedWebsite(id: string) {
    return requestJson<{ verified: boolean; details: string; website: AuthorizedWebsiteConfig }>(
      `/api/authorized-websites/${encodeURIComponent(id)}/verify`,
      { method: 'POST' }
    );
  },

  updateAuthorizedWebsite(
    id: string,
    patch: {
      autoRepairEnabled?: boolean;
      allowedOperations?: AuthorizedRecoveryOperation[];
      targetInfrastructure?: string;
      recoveryEndpointUrl?: string;
      rollbackEndpointUrl?: string;
      recoverySecret?: string;
      verificationMethod?: 'DNS_TXT' | 'HTTP_WELL_KNOWN' | 'INFRA_INTEGRATION';
      monitoringIntervalSec?: number;
    }
  ) {
    return requestJson<{ website: AuthorizedWebsiteConfig }>(
      `/api/authorized-websites/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  deleteAuthorizedWebsite(id: string) {
    return requestJson<{ deleted: boolean }>(
      `/api/authorized-websites/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  toggleWebsiteMonitoring(id: string, enabled: boolean, intervalSec?: number) {
    return requestJson<{ website: AuthorizedWebsiteConfig }>(
      `/api/authorized-websites/${encodeURIComponent(id)}/monitoring`,
      {
        method: 'POST',
        body: JSON.stringify({ enabled, intervalSec }),
      }
    );
  },

  rollbackWebsiteRecovery(id: string, reason: string, scanId?: string) {
    return requestJson<{ rolledBack: boolean; details: string }>(
      `/api/authorized-websites/${encodeURIComponent(id)}/rollback`,
      {
        method: 'POST',
        body: JSON.stringify({ reason, scanId }),
      }
    );
  },

  // -------------------------------------------------------------------------
  // HAWKEYE Unified Agent APIs
  // -------------------------------------------------------------------------
  getHawkeyeStatus(mode?: OperatingMode) {
    const qs = mode ? `?mode=${mode}` : '';
    return requestJson<{ status: HawkeyeStatusSnapshot }>(`/api/hawkeye/status${qs}`);
  },

  toggleHawkeye(enabled: boolean, mode?: OperatingMode, cancelActive = true) {
    return requestJson<{ status: HawkeyeStatusSnapshot }>('/api/hawkeye/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled, mode, cancelActive }),
    });
  },

  updateHawkeyeConfig(
    patch: Partial<Omit<HawkeyeConfig, 'updatedAt' | 'updatedBy'>>,
    mode?: OperatingMode
  ) {
    return requestJson<{ status: HawkeyeStatusSnapshot }>('/api/hawkeye/config', {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, mode }),
    });
  },

  runHawkeye(payload: { incidentId?: string; websiteUrl?: string; mode?: OperatingMode }) {
    return requestJson<{
      execution?: HawkeyeExecutionRecord;
      incident?: Incident;
      repair?: RepairRecord | null;
      report?: WebsiteInvestigationReport;
      status: HawkeyeStatusSnapshot;
    }>('/api/hawkeye/run', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: PIPELINE_TIMEOUT_MS,
    });
  },

  cancelHawkeye(executionId?: string) {
    return requestJson<{ cancelled: boolean; status: HawkeyeStatusSnapshot }>('/api/hawkeye/cancel', {
      method: 'POST',
      body: JSON.stringify({ executionId }),
    });
  },

  // -------------------------------------------------------------------------
  // LEARNING AGENT – Adaptive Intelligence Engine & SQLite Operational Memory
  // -------------------------------------------------------------------------
  getLearningDashboard(mode?: OperatingMode, projectId?: string) {
    const params = new URLSearchParams();
    if (mode) params.set('mode', mode);
    if (projectId) params.set('projectId', projectId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return requestJson<{ dashboard: LearningAgentDashboardSnapshot }>(
      `/api/learning/dashboard${qs}`
    );
  },

  toggleLearningAgent(enabled: boolean, mode?: OperatingMode) {
    return requestJson<{
      config: LearningAgentConfig;
      dashboard: LearningAgentDashboardSnapshot;
    }>('/api/learning/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled, mode }),
    });
  },

  getLearningMemory(mode?: OperatingMode, limit = 100) {
    const params = new URLSearchParams();
    if (mode) params.set('mode', mode);
    params.set('limit', String(limit));
    return requestJson<{ records: IncidentMemoryRecord[]; mode: OperatingMode; projectId: string }>(
      `/api/learning/memory?${params.toString()}`
    );
  },

  createLearningMemory(payload: {
    incidentId?: string;
    mode?: OperatingMode;
    serviceIdentifier: string;
    incidentType: string;
    errorCategory: string;
    errorSeverity: Severity;
    cpuUsage?: number | null;
    memoryUsage?: number | null;
    errorLogs: string;
    stackTrace?: string | null;
    identifiedRootCause?: string | null;
    rootCauseConfidence?: number | null;
    recommendedRecovery?: string | null;
    softwareVersion?: string | null;
    infrastructureContext?: string | null;
  }) {
    return requestJson<{ record: IncidentMemoryRecord; created: boolean }>('/api/learning/memory', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  compareIncidentHistory(incidentId: string, mode?: OperatingMode) {
    const qs = mode ? `?mode=${mode}` : '';
    return requestJson<{ comparison: IncidentComparisonPayload }>(
      `/api/learning/compare/${encodeURIComponent(incidentId)}${qs}`
    );
  },

  analyzeIncidentWithLearning(
    incidentId: string,
    mode?: OperatingMode,
    useModelRefinement = false
  ) {
    const qs = mode ? `?mode=${mode}` : '';
    return requestJson<{
      recommendation: AdaptiveRecommendation;
      comparison: IncidentComparisonPayload;
      dashboard: LearningAgentDashboardSnapshot;
    }>(`/api/learning/analyze/${encodeURIComponent(incidentId)}${qs}`, {
      method: 'POST',
      body: JSON.stringify({ useModelRefinement }),
      timeoutMs: PIPELINE_TIMEOUT_MS,
    });
  },

  submitLearningFeedback(payload: {
    incidentId: string;
    mode?: OperatingMode;
    recoveryMethod: string;
    recommendedBy?: string;
    executedBy?: string;
    executionSucceeded: boolean;
    durationSec?: number | null;
    preHealth?: Partial<HealthIndicatorsSnapshot> | null;
    postHealth?: Partial<HealthIndicatorsSnapshot> | null;
    sourceAgent?: string;
    agentExecutionDetails?: string | null;
  }) {
    return requestJson<{
      incident: IncidentMemoryRecord;
      attempt: RecoveryAttemptRecord;
      feedback: AgentFeedbackRecord;
      effectiveness: RecoveryEffectivenessRecord;
      verification: {
        outcome: string;
        healthImproved: boolean;
        summary: string;
        failureReasons: string[];
        indicatorsDelta: string[];
        alternativeSuggested: string | null;
      };
      dashboard: LearningAgentDashboardSnapshot;
    }>('/api/learning/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createLearningBackup(mode?: OperatingMode) {
    const qs = mode ? `?mode=${mode}` : '';
    return requestJson<{
      backup: SqliteBackupSummary;
      dashboard: LearningAgentDashboardSnapshot;
    }>(`/api/learning/backup${qs}`, {
      method: 'POST',
    });
  },

  updateLearningRetention(
    retentionMaxDays: number,
    retentionMaxRecords: number,
    mode?: OperatingMode
  ) {
    return requestJson<{
      config: LearningAgentConfig;
      deletedCount: number;
      dashboard: LearningAgentDashboardSnapshot;
    }>('/api/learning/retention', {
      method: 'POST',
      body: JSON.stringify({ retentionMaxDays, retentionMaxRecords, mode }),
    });
  },

  // -------------------------------------------------------------------------
  // Application Debugger (Web & Android) & Real-Time Error Predictions
  // -------------------------------------------------------------------------
  getDebuggerSessions(mode: OperatingMode) {
    return requestJson<{
      sessions: DebuggerSessionRecord[];
      predictions: RealTimePredictionSnapshot;
      total: number;
    }>(`/api/debugger/sessions?mode=${mode}`);
  },

  getRealTimePredictions(mode: OperatingMode) {
    return requestJson<{ predictions: RealTimePredictionSnapshot }>(
      `/api/debugger/predictions?mode=${mode}`
    );
  },

  analyzeWebApplication(payload: {
    mode: OperatingMode;
    websiteUrl?: string;
    pastedLogs?: string;
    files: Array<{
      name: string;
      content: string;
      encoding: 'utf8' | 'base64';
      sizeBytes?: number;
    }>;
  }) {
    return requestJson<{
      session: DebuggerSessionRecord;
      predictions: RealTimePredictionSnapshot;
    }>('/api/debugger/web/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: AI_AGENT_TIMEOUT_MS,
    });
  },

  analyzeAndroidBugReport(payload: {
    mode: OperatingMode;
    metadata?: AndroidAppMetadata;
    files: Array<{
      name: string;
      content: string;
      encoding: 'utf8' | 'base64';
      sizeBytes?: number;
    }>;
  }) {
    return requestJson<{
      session: DebuggerSessionRecord;
      predictions: RealTimePredictionSnapshot;
    }>('/api/debugger/android/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: AI_AGENT_TIMEOUT_MS,
    });
  },

  deleteDebuggerSession(id: string) {
    return requestJson<{ deleted: boolean }>(`/api/debugger/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};
