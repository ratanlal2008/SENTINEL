import { z } from 'zod';

export type OperatingMode = 'DEMO' | 'LIVE';

export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFORMATIONAL';

export type IncidentStatus =
  | 'NEW'
  | 'ANALYZING'
  | 'ROOT_CAUSE_IDENTIFIED'
  | 'FIX_GENERATED'
  | 'TESTING'
  | 'AWAITING_APPROVAL'
  | 'APPLIED'
  | 'VERIFIED'
  | 'NEEDS_MORE_INFORMATION'
  | 'TEST_FAILED'
  | 'REPAIR_FAILED'
  | 'ROLLED_BACK';

export type RepairMode =
  | 'SUGGEST_ONLY'
  | 'SANDBOX_AUTO_REPAIR'
  | 'STAGING_REPAIR'
  | 'PRODUCTION_DEPLOYMENT';

export type ComponentCategory =
  | 'Frontend'
  | 'Backend'
  | 'API'
  | 'Database'
  | 'Authentication'
  | 'Server';

export type IntegrationProvider =
  | 'github'
  | 'sentry'
  | 'datadog'
  | 'new_relic'
  | 'gcp_logging'
  | 'aws_cloudwatch'
  | 'generic_rest'
  | 'custom_webhook'
  | 'google_safe_browsing'
  | 'virustotal';

export type ConnectionStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'CONFIGURATION_REQUIRED'
  | 'ERROR';

export type AgentName =
  | 'MONITORING_AGENT'
  | 'ERROR_DETECTION_AGENT'
  | 'WEBSITE_CRASH_DETECTION_AGENT'
  | 'MALWARE_DETECTION_AGENT'
  | 'SPAM_DETECTION_AGENT'
  | 'HAWKEYE_AGENT'
  | 'LEARNING_AGENT'
  | 'RECOVERY_VERIFICATION_AGENT';

export const ACTIVE_AGENT_NAMES: readonly AgentName[] = [
  'MONITORING_AGENT',
  'ERROR_DETECTION_AGENT',
  'WEBSITE_CRASH_DETECTION_AGENT',
  'MALWARE_DETECTION_AGENT',
  'SPAM_DETECTION_AGENT',
  'HAWKEYE_AGENT',
  'LEARNING_AGENT',
  'RECOVERY_VERIFICATION_AGENT',
] as const;

export type AgentExecutionStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';

export interface NormalizedLog {
  id: string;
  mode: OperatingMode;
  timestamp: string;
  level: Severity;
  errorType: string;
  service: ComponentCategory;
  source: string;
  message: string;
  rawRedacted: string;
  redactionCount: number;
  requestId: string | null;
  httpStatus: number | null;
  stackTrace: string | null;
  fingerprint: string;
  incidentId: string;
  duplicateCount: number;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface AgentRunRecord {
  runId: string;
  jobId: string;
  incidentId: string;
  agent: AgentName;
  responsibility: string;
  status: AgentExecutionStatus;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  inputSummary: string;
  outputSummary: string | null;
  error: string | null;
  retryCount: number;
}

export const RootCauseOutputSchema = z.object({
  incidentId: z.string(),
  errorSummary: z.string(),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL']),
  affectedService: z.enum(['Frontend', 'Backend', 'API', 'Database', 'Authentication', 'Server']),
  affectedFiles: z.array(z.string()).default([]),
  primaryRootCause: z.string(),
  suggestedSolution: z.string().optional(),
  confirmedEvidence: z.array(z.string()),
  hypotheses: z.array(z.string()),
  relevantTimestamps: z.array(z.string()),
  alternativeHypotheses: z.array(z.string()),
  confidenceScore: z.number().min(0).max(100),
  missingInformation: z.array(z.string()),
  recommendedNextStep: z.string(),
  analyzedAt: z.string(),
  modelUsed: z.string(),
});

export type RootCauseAnalysisOutput = z.infer<typeof RootCauseOutputSchema>;

export const DebuggingOutputSchema = z.object({
  incidentId: z.string(),
  originalError: z.string(),
  sourceCodeAvailable: z.boolean(),
  problematicCodeLocation: z.string(),
  whyErrorOccurs: z.string(),
  proposedFixSummary: z.string(),
  beforeSnippet: z.string(),
  suggestedCode: z.string(),
  debuggingCommands: z.array(z.string()),
  configurationChanges: z.array(z.string()),
  possibleSideEffects: z.array(z.string()),
  verificationChecklist: z.array(z.string()),
  expectedResult: z.string(),
  generatedAt: z.string(),
  modelUsed: z.string(),
});

export type DebuggingOutput = z.infer<typeof DebuggingOutputSchema>;

export interface SandboxTestCheck {
  name: string;
  status: 'PASSED' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  details: string;
}

export interface SandboxTestResult {
  testRunId: string;
  executedAt: string;
  environment: 'ISOLATED_SANDBOX';
  overallStatus: 'PASSED' | 'FAILED';
  checks: SandboxTestCheck[];
  syntaxValid: boolean;
  buildCheckPassed: boolean;
  regressionCheckPassed: boolean;
  comparisonWithOriginalError: string;
}

export interface RepairWorkflowStep {
  step: number;
  title: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'BLOCKED' | 'SKIPPED';
  timestamp: string | null;
  details: string;
}

export interface RepairRecord {
  id: string;
  incidentId: string;
  mode: OperatingMode;
  repairMode: RepairMode;
  eligible: boolean;
  eligibilityReason: string;
  repositoryConnected: boolean;
  deploymentConnected: boolean;
  branchName: string | null;
  branchUrl: string | null;
  backupId: string | null;
  backupStatus: 'NOT_CREATED' | 'CREATED' | 'RESTORED';
  filesAffected: string[];
  originalCodeSnapshot: string;
  proposedCode: string;
  diffPreview: string;
  status:
    | 'PROPOSED'
    | 'BRANCH_CREATED'
    | 'SANDBOX_APPLIED'
    | 'TESTING'
    | 'TESTS_PASSED'
    | 'TESTS_FAILED'
    | 'AWAITING_APPROVAL'
    | 'APPROVED'
    | 'APPLIED_STAGING'
    | 'APPLIED_PRODUCTION'
    | 'VERIFIED'
    | 'ROLLED_BACK'
    | 'FAILED';
  testResult: SandboxTestResult | null;
  approvedBy: string | null;
  approvedAt: string | null;
  appliedAt: string | null;
  appliedTarget: 'SANDBOX' | 'STAGING' | 'PRODUCTION' | null;
  rolledBackAt: string | null;
  rolledBackBy: string | null;
  rollbackReason: string | null;
  repairReport: string | null;
  workflowSteps: RepairWorkflowStep[];
  createdAt: string;
  updatedAt: string;
}

export interface PerformanceSnapshot {
  id: string;
  mode: OperatingMode;
  timestamp: string;
  responseTimeMs: number | null;
  apiLatencyMs: number | null;
  pageLoadTimeMs: number | null;
  httpErrorRatePct: number | null;
  cpuUtilizationPct: number | null;
  memoryUtilizationPct: number | null;
  dbQueryLatencyMs: number | null;
  requestVolumeRpm: number | null;
  throughputRps: number | null;
  availabilityPct: number | null;
  incidentId?: string | null;
  phase?: 'BASELINE' | 'PRE_REPAIR' | 'POST_REPAIR';
  source: string;
}

export interface SimilarHistoricalFix {
  fixId: string;
  incidentId: string;
  errorType: string;
  service: ComponentCategory;
  rootCause: string;
  repairAction: string;
  finalOutcome: string;
  similarityScore: number;
  disclaimer: string;
}

export interface Incident {
  id: string;
  mode: OperatingMode;
  fingerprint: string;
  title: string;
  errorType: string;
  errorMessage: string;
  service: ComponentCategory;
  severity: Severity;
  status: IncidentStatus;
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  logIds: string[];
  stackTrace: string | null;
  requestIds: string[];
  rca: RootCauseAnalysisOutput | null;
  debugging: DebuggingOutput | null;
  repairId: string | null;
  similarHistoricalFixes: SimilarHistoricalFix[];
  learningRecommendation?: AdaptiveRecommendation | null;
  agentRuns: AgentRunRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface FixHistoryEntry {
  id: string;
  incidentId: string;
  repairId: string | null;
  mode: OperatingMode;
  errorType: string;
  service: ComponentCategory;
  originalError: string;
  errorTimestamp: string;
  rootCause: string;
  aiSolution: string;
  modifiedFiles: string[];
  diffPreview: string;
  repairAction: string;
  agentResponsible: string;
  testResult: 'PENDING' | 'PASSED' | 'FAILED' | 'SKIPPED';
  approvalInfo: string;
  deploymentStatus: 'NOT_DEPLOYED' | 'SANDBOX' | 'STAGING' | 'PRODUCTION' | 'ROLLED_BACK';
  rollbackStatus: 'NONE' | 'ROLLED_BACK';
  performanceAfterRepair: string;
  finalOutcome: IncidentStatus;
  agentTimeline: AgentRunRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationConfig {
  provider: IntegrationProvider;
  name: string;
  category: 'Repository' | 'Error Tracking' | 'Observability' | 'Cloud Logging' | 'Security Intelligence' | 'Custom';
  description: string;
  status: ConnectionStatus;
  configured: boolean;
  monitoringActive: boolean;
  lastTestedAt: string | null;
  lastError: string | null;
  endpointUrl: string;
  projectOrRepo: string;
  hasSecretSaved: boolean;
  setupInstructions: string[];
  requiredFields: Array<{
    key: string;
    label: string;
    type: 'text' | 'password' | 'url';
    placeholder: string;
    required: boolean;
  }>;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  role: 'admin' | 'engineer' | 'viewer' | 'system';
  action: string;
  targetId: string;
  mode: OperatingMode;
  status: 'SUCCESS' | 'DENIED' | 'ERROR';
  details: string;
}

export interface DashboardMetrics {
  mode: OperatingMode;
  isDemoData: boolean;
  totalErrors: number;
  criticalErrors: number;
  activeIncidents: number;
  resolvedIncidents: number;
  websiteUptimePct: number | null;
  avgResponseTimeMs: number | null;
  pendingRepairs: number;
  successfulRepairs: number;
}

export interface DashboardCharts {
  mode: OperatingMode;
  timeframe: 'hour' | 'day' | 'week' | 'month';
  errorTrends: Array<{
    bucket: string;
    critical: number;
    warning: number;
    informational: number;
    total: number;
  }>;
  severityDistribution: Array<{
    severity: 'Critical' | 'High' | 'Medium' | 'Low';
    count: number;
  }>;
  errorsByComponent: Array<{
    component: ComponentCategory;
    count: number;
  }>;
  websitePerformance: Array<{
    time: string;
    responseTimeMs: number;
    apiLatencyMs: number;
    errorRatePct: number;
  }>;
  repairStatistics: Array<{
    stage: 'Generated' | 'Tested' | 'Approved' | 'Applied' | 'Verified' | 'Rolled Back';
    count: number;
  }>;
  frequentErrors: Array<{
    errorType: string;
    service: ComponentCategory;
    count: number;
  }>;
}

export interface SentinelStreamEvent {
  id: string;
  type:
    | 'connected'
    | 'log_ingested'
    | 'incident_created'
    | 'incident_updated'
    | 'agent_status'
    | 'repair_updated'
    | 'integration_updated'
    | 'critical_alert'
    | 'monitoring_status'
    | 'website_scan_started'
    | 'website_scan_progress'
    | 'website_scan_completed'
    | 'website_health_alert'
    | 'hawkeye_state_updated'
    | 'hawkeye_execution_progress'
    | 'learning_agent_updated'
    | 'debugger_analysis_started'
    | 'debugger_analysis_progress'
    | 'debugger_analysis_completed'
    | 'error_prediction_updated';
  timestamp: string;
  mode: OperatingMode;
  payload: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Website URL Analysis, Malware/Spam Detection-Only & Autonomous Crash Recovery
// ---------------------------------------------------------------------------

export type WebsiteHealthStatusLabel =
  | 'Healthy'
  | 'Degraded'
  | 'Critical'
  | 'Unavailable'
  | 'Malware Suspected'
  | 'Malware Detected'
  | 'Spam Suspected'
  | 'Spam Detected'
  | 'Repair Running'
  | 'Repaired'
  | 'Recovery Failed'
  | 'Verification Pending';

export interface DnsCheckResult {
  status: 'RESOLVED' | 'FAILED' | 'BLOCKED';
  hostname: string;
  ipv4: string[];
  ipv6: string[];
  cnames: string[];
  resolutionTimeMs: number;
  error: string | null;
}

export interface TlsCheckResult {
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'INVALID' | 'ERROR' | 'NOT_APPLICABLE';
  protocol: string | null;
  cipher: string | null;
  authorized: boolean;
  authorizationError: string | null;
  subject: string | null;
  issuer: string | null;
  validFrom: string | null;
  validTo: string | null;
  daysRemaining: number | null;
  error: string | null;
}

export interface RedirectHop {
  fromUrl: string;
  toUrl: string;
  statusCode: number;
  latencyMs: number;
}

export interface HttpCheckResult {
  reachable: boolean;
  statusCode: number | null;
  statusText: string | null;
  finalUrl: string;
  responseTimeMs: number;
  contentType: string | null;
  contentLengthBytes: number;
  truncated: boolean;
  redirectChain: RedirectHop[];
  redirectLoopDetected: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface SecurityHeadersResult {
  present: string[];
  missing: string[];
  warnings: string[];
  serverHeader: string | null;
  xPoweredBy: string | null;
  contentType: string | null;
}

export type CrashFailureClassification =
  | 'HEALTHY'
  | 'COMPLETELY_UNAVAILABLE'
  | 'PARTIALLY_UNAVAILABLE'
  | 'RESPONDING_SLOWLY'
  | 'BACKEND_UNAVAILABLE'
  | 'FRONTEND_ERROR'
  | 'THIRD_PARTY_API_FAILURE'
  | 'NETWORK_CONNECTIVITY'
  | 'SSL_TLS_FAILURE'
  | 'REDIRECT_FAILURE';

export interface CrashDetectionReport {
  isCrashDetected: boolean;
  isDegraded: boolean;
  classification: CrashFailureClassification;
  severity: Severity;
  summary: string;
  evidence: string[];
  correlatedIncidentIds: string[];
  httpStatus: number | null;
  responseTimeMs: number;
  autoRepairEligibleCategory: boolean;
  detectedAt: string;
}

export interface ThreatProviderStatus {
  provider: 'Google Safe Browsing' | 'VirusTotal' | 'Passive Content Inspector';
  status: 'CONNECTED_CHECKED' | 'DISCONNECTED' | 'RATE_LIMITED' | 'ERROR';
  verdict: 'CLEAN' | 'SUSPICIOUS' | 'MALICIOUS' | 'UNAVAILABLE';
  details: string;
}

export interface MalwareFinding {
  id: string;
  websiteUrl: string;
  detectionTimestamp: string;
  threatCategory:
    | 'MALWARE'
    | 'PHISHING'
    | 'UNWANTED_SOFTWARE'
    | 'OBFUSCATED_SCRIPT'
    | 'HIDDEN_IFRAME'
    | 'SUSPICIOUS_REDIRECT'
    | 'SUSPICIOUS_DOWNLOAD'
    | 'CREDENTIAL_HARVESTING';
  severity: Severity;
  suspiciousIndicator: string;
  evidence: string;
  detectionSource: string;
  confidenceLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  recommendedHumanAction: string;
}

export interface MalwareDetectionReport {
  policy: 'DETECTION_ONLY';
  autoRepairAllowed: false;
  autoRepairTriggered: false;
  status: 'Healthy' | 'Malware Suspected' | 'Malware Detected';
  summary: string;
  providerStatuses: ThreatProviderStatus[];
  findings: MalwareFinding[];
  scannedAt: string;
}

export interface SpamFinding {
  id: string;
  classification:
    | 'SEO_SPAM'
    | 'HIDDEN_SPAM_LINKS'
    | 'PHISHING_SCAM_KEYWORDS'
    | 'EXCESSIVE_EXTERNAL_LINKS'
    | 'AD_POPUNDER_INJECTION'
    | 'UNAUTHORIZED_REDIRECT'
    | 'CLOAKING_SUSPECTED'
    | 'BASELINE_CONTENT_TAMPERING';
  suspiciousContentDetected: string;
  affectedUrl: string;
  evidence: string;
  detectionTime: string;
  severity: Severity;
  confidenceLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  recommendedHumanAction: string;
}

export interface SpamDetectionReport {
  policy: 'DETECTION_ONLY';
  autoRepairAllowed: false;
  autoRepairTriggered: false;
  status: 'Healthy' | 'Spam Suspected' | 'Spam Detected';
  summary: string;
  findings: SpamFinding[];
  baselineComparison: {
    hasBaseline: boolean;
    changed: boolean;
    summary: string;
  };
  scannedAt: string;
}

export type AuthorizedRecoveryOperation =
  | 'RESTART_SERVICE'
  | 'RESTART_CONTAINER'
  | 'ROLLBACK_DEPLOYMENT'
  | 'CLEAR_CACHE'
  | 'RESTORE_CONFIGURATION'
  | 'SCALE_INSTANCE'
  | 'TRIGGER_RECOVERY_WEBHOOK'
  | 'CREATE_GITHUB_FIX_BRANCH';

export interface AuthorizedWebsiteConfig {
  id: string;
  url: string;
  origin: string;
  hostname: string;
  mode: OperatingMode;
  ownershipStatus: 'UNVERIFIED' | 'VERIFIED';
  verificationMethod: 'DNS_TXT' | 'HTTP_WELL_KNOWN' | 'INFRA_INTEGRATION';
  verificationToken: string;
  verifiedAt: string | null;
  verificationDetails: string | null;
  autoRepairEnabled: boolean;
  allowedOperations: AuthorizedRecoveryOperation[];
  targetInfrastructure: string;
  recoveryEndpointUrl: string;
  rollbackEndpointUrl: string;
  hasRecoverySecret: boolean;
  monitoringEnabled: boolean;
  monitoringIntervalSec: number;
  lastCheckedAt: string | null;
  lastStatus: WebsiteHealthStatusLabel | null;
  baselineContentHash: string | null;
  baselineTitle: string | null;
  baselineLinkCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebsiteRootCauseReport {
  websiteUrl: string;
  status: WebsiteHealthStatusLabel;
  detectedProblem: string;
  errorCategory: string;
  severity: Severity;
  mostLikelyRootCause: string;
  supportingEvidence: string[];
  affectedServices: string[];
  alternativeCauses: string[];
  confidenceLevel: number;
  missingInformation: string[];
  recommendedSolution: string;
  recoveryStrategy: string;
  repairEligibility: 'AUTO_REPAIR_AUTHORIZED' | 'AUTHORIZATION_REQUIRED' | 'NOT_NEEDED_HEALTHY' | 'DETECTION_ONLY_SECURITY';
  externalObservations: string[];
  authenticatedInfrastructureData: string[];
  analyzedAt: string;
  modelUsed: string;
}

export interface WebsiteAutoRepairExecution {
  executionId: string;
  incidentId: string | null;
  websiteUrl: string;
  authorizedWebsiteId: string | null;
  rootCause: string;
  repairStrategy: string;
  targetInfrastructure: string;
  authorizedOperation: AuthorizedRecoveryOperation | null;
  executed: boolean;
  skippedReason: string | null;
  executedAt: string | null;
  executionOutput: string;
  repairStatus: 'NOT_TRIGGERED' | 'AUTHORIZATION_REQUIRED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'ROLLED_BACK';
  backupSnapshotRef: string | null;
  rollbackStatus: 'NONE' | 'AVAILABLE' | 'ROLLED_BACK' | 'ROLLBACK_FAILED';
  verificationResult: {
    verifiedAt: string;
    status: WebsiteHealthStatusLabel;
    httpStatus: number | null;
    responseTimeMs: number | null;
    recovered: boolean;
    details: string;
  } | null;
}

export interface WebsiteScanProgressStep {
  step: string;
  agent: AgentName;
  status: 'RUNNING' | 'COMPLETED' | 'WARNING' | 'FAILED' | 'SKIPPED';
  message: string;
  timestamp: string;
}

export interface WebsiteInvestigationReport {
  scanId: string;
  mode: OperatingMode;
  websiteUrl: string;
  finalUrl: string;
  hostname: string;
  incidentId: string | null;
  scannedAt: string;
  completedAt: string;
  durationMs: number;
  overallStatus: WebsiteHealthStatusLabel;
  ownershipStatus: 'VERIFIED' | 'UNVERIFIED';
  autoRepairPolicyActive: boolean;
  dns: DnsCheckResult;
  tls: TlsCheckResult;
  http: HttpCheckResult;
  securityHeaders: SecurityHeadersResult;
  crashReport: CrashDetectionReport;
  malwareReport: MalwareDetectionReport;
  spamReport: SpamDetectionReport;
  rootCauseReport: WebsiteRootCauseReport;
  autoRepairExecution: WebsiteAutoRepairExecution;
  progressSteps: WebsiteScanProgressStep[];
  dataSourcesUsed: {
    externalProbes: string[];
    authenticatedSources: string[];
    unavailableSources: string[];
  };
  hawkeyeExecutionId?: string | null;
}

// ---------------------------------------------------------------------------
// HAWKEYE Unified Agent Types (Root Cause Analysis + AI Debugging + Auto-Repair)
// ---------------------------------------------------------------------------

export type HawkeyeStageState =
  | 'IDLE'
  | 'WAITING'
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'EXECUTING'
  | 'COMPLETED'
  | 'SUCCESSFUL'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED';

export interface HawkeyeStageRecord {
  status: HawkeyeStageState;
  startedAt: string | null;
  completedAt: string | null;
  summary: string | null;
  error: string | null;
}

export interface HawkeyeExecutionStages {
  rootCauseAnalysis: HawkeyeStageRecord;
  aiDebugging: HawkeyeStageRecord;
  repairPlanning: HawkeyeStageRecord;
  autoRepair: HawkeyeStageRecord;
  recoveryVerification: HawkeyeStageRecord;
}

export type HawkeyeStageKey =
  | 'ROOT_CAUSE_ANALYSIS'
  | 'AI_DEBUGGING'
  | 'REPAIR_PLANNING'
  | 'AUTHORIZATION_CHECK'
  | 'AUTO_REPAIR'
  | 'RECOVERY_VERIFICATION'
  | 'DONE';

export interface HawkeyeExecutionRecord {
  executionId: string;
  incidentId: string | null;
  websiteUrl: string | null;
  mode: OperatingMode;
  triggerSource:
    | 'CONTROL_CENTER'
    | 'HAWKEYE_WORKSPACE'
    | 'SENTINEL_AI_CHAT'
    | 'WEBSITE_URL_ANALYZER'
    | 'AUTO_INCIDENT_TRIGGER';
  actor: string;
  overallStatus: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'BLOCKED' | 'AWAITING_APPROVAL';
  currentStage: HawkeyeStageKey;
  startedAt: string;
  completedAt: string | null;
  attemptsUsed: number;
  stages: HawkeyeExecutionStages;
  resultSummary: string;
  rollbackRecommended: boolean;
  repairId: string | null;
  learningSupport?: AdaptiveRecommendation | null;
  error: string | null;
}

export interface HawkeyeConfig {
  enabled: boolean;
  autoInvestigateIncidents: boolean;
  autoRepairAuthorizedWebsites: boolean;
  allowedRepairOperations: AuthorizedRecoveryOperation[];
  maxRepairAttempts: number;
  repairTimeoutSec: number;
  autoRollbackOnFailure: boolean;
  monitoringIntegration: string;
  deploymentIntegration: string;
  activityLoggingEnabled: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface HawkeyeStatusSnapshot {
  agentId: 'HAWKEYE_AGENT';
  agentName: 'HAWKEYE';
  fullName: 'Intelligent Root Cause Analysis, Debugging & Autonomous Repair Agent';
  description: string;
  enabled: boolean;
  runtimeStatus: 'DISABLED' | 'IDLE' | 'RUNNING' | 'CANCELLING';
  currentActivity: string;
  lastExecutionAt: string | null;
  metrics: {
    totalIncidentsAnalyzed: number;
    successfulRepairs: number;
    failedRepairs: number;
  };
  config: HawkeyeConfig;
  activeExecution: HawkeyeExecutionRecord | null;
  history: HawkeyeExecutionRecord[];
}

// ---------------------------------------------------------------------------
// Adaptive Intelligence System & LEARNING AGENT Types
// ---------------------------------------------------------------------------

export type LearningAgentStatusState =
  | 'Active'
  | 'Learning'
  | 'Analyzing History'
  | 'Generating Recommendations'
  | 'Idle'
  | 'Error'
  | 'Disabled';

export type RecoveryVerificationOutcome =
  | 'SUCCESSFUL'
  | 'PARTIALLY_SUCCESSFUL'
  | 'FAILED'
  | 'INCONCLUSIVE';

export type SimilarityMatchTier = 'EXACT' | 'PARTIAL' | 'WEAK';

export interface HealthIndicatorsSnapshot {
  capturedAt: string;
  websiteAvailable: boolean | null;
  httpStatus: number | null;
  appHealthy: boolean | null;
  responseTimeMs: number | null;
  errorFrequencyPerMin: number | null;
  cpuUtilizationPct: number | null;
  memoryUtilizationPct: number | null;
  serviceAvailable: boolean | null;
  logErrorSummary: string | null;
}

export interface IncidentMemoryRecord {
  id: number;
  incidentId: string;
  mode: OperatingMode;
  projectId: string;
  incidentTimestamp: string;
  serviceIdentifier: string;
  incidentType: string;
  errorCategory: string;
  errorSeverity: Severity;
  cpuUsage: number | null;
  memoryUsage: number | null;
  errorLogs: string;
  stackTrace: string | null;
  identifiedRootCause: string | null;
  rootCauseConfidence: number | null;
  recommendedRecovery: string | null;
  recoveryActionPerformed: string | null;
  recoveryOutcome: RecoveryVerificationOutcome | 'PENDING' | 'NOT_ATTEMPTED';
  recoveryDurationSec: number | null;
  verificationResult: string | null;
  agentExecutionDetails: string | null;
  softwareVersion: string | null;
  infrastructureContext: string | null;
  outcomeLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecoveryAttemptRecord {
  id: number;
  incidentId: string;
  mode: OperatingMode;
  projectId: string;
  attemptNumber: number;
  recoveryMethod: string;
  recommendedBy: string;
  executedBy: string;
  executionSucceeded: boolean;
  verificationOutcome: RecoveryVerificationOutcome;
  durationSec: number | null;
  preHealth: HealthIndicatorsSnapshot | null;
  postHealth: HealthIndicatorsSnapshot | null;
  failureReasons: string[];
  verificationSummary: string;
  createdAt: string;
}

export interface LearningInsightRecord {
  id: number;
  mode: OperatingMode;
  projectId: string;
  insightKey: string;
  insightType:
    | 'RECURRING_ROOT_CAUSE'
    | 'SUCCESSFUL_RECOVERY_PATTERN'
    | 'FAILED_RECOVERY_WARNING'
    | 'SYSTEM_BEHAVIOR_CHANGE'
    | 'IMPROVED_STRATEGY';
  title: string;
  summary: string;
  incidentType: string;
  rootCause: string | null;
  recoveryMethod: string | null;
  supportingIncidentIds: string[];
  sampleSize: number;
  successRatePct: number | null;
  confidenceNote: string;
  updatedAt: string;
}

export interface IncidentRelationshipRecord {
  id: number;
  mode: OperatingMode;
  projectId: string;
  sourceIncidentId: string;
  relatedIncidentId: string;
  similarityScore: number;
  matchTier: SimilarityMatchTier;
  explanation: string;
  createdAt: string;
}

export interface AgentFeedbackRecord {
  id: number;
  incidentId: string;
  attemptId: number | null;
  mode: OperatingMode;
  projectId: string;
  sourceAgent: string;
  verificationOutcome: RecoveryVerificationOutcome;
  commandSucceeded: boolean;
  healthImproved: boolean;
  feedbackSummary: string;
  failureAnalysis: string | null;
  alternativeSuggested: string | null;
  createdAt: string;
}

export interface RecoveryEffectivenessRecord {
  id: number;
  mode: OperatingMode;
  projectId: string;
  incidentType: string;
  recoveryMethod: string;
  totalAttempts: number;
  successfulCount: number;
  partialCount: number;
  failedCount: number;
  inconclusiveCount: number;
  successRatePct: number;
  avgDurationSec: number | null;
  lastOutcome: RecoveryVerificationOutcome;
  lastUsedAt: string;
}

export interface SimilarIncidentMatch {
  incidentId: string;
  incidentTimestamp: string;
  serviceIdentifier: string;
  incidentType: string;
  errorCategory: string;
  errorSeverity: Severity;
  identifiedRootCause: string | null;
  recoveryActionPerformed: string | null;
  recoveryOutcome: RecoveryVerificationOutcome | 'PENDING' | 'NOT_ATTEMPTED';
  recoveryDurationSec: number | null;
  cpuUsage: number | null;
  memoryUsage: number | null;
  similarityScore: number;
  matchTier: SimilarityMatchTier;
  matchedSignals: string[];
  similarityExplanation: string;
  infrastructureDriftWarnings: string[];
}

export interface FailedMethodWarning {
  recoveryMethod: string;
  failedCount: number;
  totalAttempts: number;
  lastFailureReason: string;
  cautionNote: string;
}

export interface AdaptiveRecommendation {
  incidentId: string;
  generatedAt: string;
  learningEnabled: boolean;
  disabledNotice: string | null;
  hasHistoricalEvidence: boolean;
  similarIncidentsCount: number;
  exactMatchesCount: number;
  partialMatchesCount: number;
  weakMatchesCount: number;
  recommendedRecovery: string | null;
  alternativeStrategies: string[];
  rationale: string;
  evidenceSummary: string;
  sampleSize: number;
  historicalSuccessRatePct: number | null;
  uncertaintyNotice: string | null;
  requiresHumanInvestigation: boolean;
  humanInvestigationReason: string | null;
  previouslyFailedMethods: FailedMethodWarning[];
  behaviorChangeNotes: string[];
  safetyChecks: string[];
  similarIncidents: SimilarIncidentMatch[];
  retrievalNote: string;
  modelRefined: boolean;
}

export interface LearningAgentConfig {
  enabled: boolean;
  retentionMaxDays: number;
  retentionMaxRecords: number;
  updatedAt: string;
  updatedBy: string;
}

export interface LearningAgentMetrics {
  totalHistoricalIncidents: number;
  similarIncidentsFound: number;
  successfulRecoveryPatterns: number;
  failedRecoveryPatterns: number;
  repeatedRootCauses: number;
  recoverySuccessRatePct: number | null;
  recoverySampleSize: number;
  recommendationsGenerated: number;
  historicalIncidentsAnalyzed: number;
}

export interface LearningAgentCharts {
  incidentTrends: Array<{
    date: string;
    total: number;
    successful: number;
    failed: number;
  }>;
  recoveryOutcomes: Array<{
    outcome: 'Successful' | 'Partially Successful' | 'Failed' | 'Inconclusive';
    count: number;
  }>;
  repeatedRootCauses: Array<{
    rootCause: string;
    count: number;
    avgConfidence: number | null;
  }>;
  recoveryEffectiveness: Array<{
    method: string;
    successRatePct: number;
    attempts: number;
    successful: number;
    failed: number;
    avgDurationSec: number | null;
  }>;
  incidentPatterns: Array<{
    incidentType: string;
    count: number;
    repeatedCount: number;
    resolvedCount: number;
  }>;
}

export interface SqliteBackupSummary {
  fileName: string;
  createdAt: string;
  sizeBytes: number;
}

export interface LearningAgentDashboardSnapshot {
  agentId: 'LEARNING_AGENT';
  agentName: 'LEARNING AGENT – Adaptive Intelligence Engine';
  description: string;
  status: LearningAgentStatusState;
  currentActivity: string;
  lastError: string | null;
  lastActivityAt: string | null;
  enabled: boolean;
  config: LearningAgentConfig;
  mode: OperatingMode;
  projectId: string;
  storageEngine: 'SQLite (WAL)';
  metrics: LearningAgentMetrics;
  charts: LearningAgentCharts;
  recentMemory: IncidentMemoryRecord[];
  insights: LearningInsightRecord[];
  effectiveness: RecoveryEffectivenessRecord[];
  backups: SqliteBackupSummary[];
}

export interface IncidentComparisonPayload {
  currentIncident: IncidentMemoryRecord | null;
  recommendation: AdaptiveRecommendation | null;
  attempts: RecoveryAttemptRecord[];
  feedback: AgentFeedbackRecord[];
}

// ---------------------------------------------------------------------------
// Application Debugger (Web & Android) & Real-Time Error Prediction Types
// ---------------------------------------------------------------------------

export type DebuggerPlatform = 'WEB' | 'ANDROID';

export interface AndroidAppMetadata {
  appName?: string;
  packageName?: string;
  deviceModel?: string;
  androidVersion?: string;
  approxErrorTime?: string;
  issueDescription?: string;
}

export interface DebuggerUploadedFileMeta {
  name: string;
  format: string;
  sizeBytes: number;
  extractedFilesCount?: number;
  status: 'PARSED' | 'PARTIAL' | 'SKIPPED';
  warning?: string;
}

export interface ParsedDiagnosticError {
  id: string;
  title: string;
  category:
    | 'Crash / Fatal Exception'
    | 'ANR (Application Not Responding)'
    | 'Memory / OOM'
    | 'Native Crash / Tombstone'
    | 'HTTP / Server Error'
    | 'Browser Console / Runtime'
    | 'Network / Connectivity'
    | 'Database / Storage'
    | 'Authentication / Permission'
    | 'Configuration / Build'
    | 'Application Error';
  severity: Severity;
  exceptionType: string;
  message: string;
  stackTrace: string | null;
  processName: string | null;
  packageName: string | null;
  pid: string | null;
  timestamp: string | null;
  sourceFile: string;
  lineNumber: number | null;
  occurrences: number;
}

export interface AndroidBugReportSummary {
  deviceModel: string | null;
  manufacturer: string | null;
  androidVersion: string | null;
  sdkLevel: string | null;
  buildFingerprint: string | null;
  detectedPackages: string[];
  extractedFiles: string[];
  skippedEntriesCount: number;
  totalLogLinesScanned: number;
  fatalCrashCount: number;
  anrCount: number;
  oomCount: number;
  nativeCrashCount: number;
  networkOrPermissionErrorCount: number;
  redactionCount: number;
  redactedCategories: string[];
}

export interface WebDiagnosticSummary {
  extractedFiles: string[];
  formatsDetected: string[];
  totalLinesScanned: number;
  httpErrorCount: number;
  consoleErrorCount: number;
  serverExceptionCount: number;
  databaseOrNetworkErrorCount: number;
  redactionCount: number;
  redactedCategories: string[];
}

export interface DebuggerRootCauseAnalysis {
  summary: string;
  primaryRootCause: string;
  severity: Severity;
  confidenceScore: number;
  affectedComponent: string;
  evidenceLines: string[];
  likelyFailureChain: string[];
  stepByStepFix: string[];
  codeOrConfigRecommendation: string;
  verificationChecklist: string[];
  privacyAndScopeNote: string;
  modelUsed: string;
  analyzedAt: string;
}

export interface ErrorPredictionItem {
  id: string;
  platform: 'WEB' | 'ANDROID' | 'PLATFORM';
  riskLevel: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  predictedErrorType: string;
  affectedTarget: string;
  likelihoodPct: number;
  timeHorizon: string;
  basedOnSampleSize: number;
  rationale: string;
  earlyWarningSignals: string[];
  preventiveActions: string[];
  relatedIncidentIds: string[];
  updatedAt: string;
}

export interface RealTimePredictionSnapshot {
  mode: OperatingMode;
  overallRiskLevel: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW' | 'BASELINE';
  riskScore: number;
  activeIncidentVelocityPerHour: number;
  analyzedIncidentsCount: number;
  debuggerSessionsCount: number;
  predictions: ErrorPredictionItem[];
  connectedSourcesSummary: {
    incidentsTracked: number;
    sqliteMemoryRecords: number;
    webDebuggerSessions: number;
    androidDebuggerSessions: number;
    websiteScansTracked: number;
  };
  honestyNotice: string;
  generatedAt: string;
}

export interface DebuggerSessionRecord {
  id: string;
  mode: OperatingMode;
  platform: DebuggerPlatform;
  createdAt: string;
  updatedAt: string;
  status: 'COMPLETED' | 'NO_ERRORS_FOUND' | 'FAILED';
  targetLabel: string;
  websiteUrl: string | null;
  websiteReport: WebsiteInvestigationReport | null;
  androidMetadata: AndroidAppMetadata | null;
  files: DebuggerUploadedFileMeta[];
  androidSummary: AndroidBugReportSummary | null;
  webSummary: WebDiagnosticSummary | null;
  errors: ParsedDiagnosticError[];
  rca: DebuggerRootCauseAnalysis;
  linkedIncidentIds: string[];
  learningRecommendation: AdaptiveRecommendation | null;
  redactionCount: number;
  redactedCategories: string[];
}




