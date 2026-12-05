import crypto from 'node:crypto';
import type {
  AuthorizedRecoveryOperation,
  HawkeyeConfig,
  HawkeyeExecutionRecord,
  HawkeyeExecutionStages,
  HawkeyeStageKey,
  HawkeyeStageRecord,
  HawkeyeStageState,
  HawkeyeStatusSnapshot,
  Incident,
  OperatingMode,
  RepairRecord,
} from '../../shared/types.ts';
import { publishStreamEvent, sentinelStore } from '../store/sentinelStore.ts';
import {
  runDebuggingAgent,
  runRootCauseAnalysisAgent,
  runSandboxTestsAction,
  upsertFixHistoryFromIncident,
} from './orchestrator.ts';
import { learningAgent } from './learningAgent.ts';

const HAWKEYE_DESCRIPTION =
  'HAWKEYE is the central intelligent agent responsible for investigating website crashes, identifying root causes, analyzing technical errors, generating debugging solutions, and executing authorized automatic website recovery operations.';

// Active execution tracking for real cancellation & duplicate-execution prevention
const activeControllers = new Map<string, AbortController>();
const activeTargetKeys = new Map<string, string>(); // key (incidentId or websiteUrl) -> executionId
let cancellingFlag = false;

function emptyStage(initialStatus: HawkeyeStageState): HawkeyeStageRecord {
  return {
    status: initialStatus,
    startedAt: null,
    completedAt: null,
    summary: null,
    error: null,
  };
}

export function createInitialHawkeyeStages(): HawkeyeExecutionStages {
  return {
    rootCauseAnalysis: emptyStage('IDLE'),
    aiDebugging: emptyStage('IDLE'),
    repairPlanning: emptyStage('IDLE'),
    autoRepair: emptyStage('WAITING'),
    recoveryVerification: emptyStage('PENDING'),
  };
}

export function getHawkeyeConfig(): HawkeyeConfig {
  return sentinelStore.getState().hawkeyeConfig;
}

export function isHawkeyeEnabled(): boolean {
  return Boolean(sentinelStore.getState().hawkeyeConfig?.enabled);
}

function getActiveExecution(): HawkeyeExecutionRecord | null {
  const execs = sentinelStore.getState().hawkeyeExecutions;
  return execs.find((e) => e.overallStatus === 'RUNNING') ?? null;
}

export function getHawkeyeStatus(mode?: OperatingMode): HawkeyeStatusSnapshot {
  const state = sentinelStore.getState();
  const config = state.hawkeyeConfig;
  const scopedHistory = mode
    ? state.hawkeyeExecutions.filter((e) => e.mode === mode)
    : state.hawkeyeExecutions;
  const active = scopedHistory.find((e) => e.overallStatus === 'RUNNING') ?? getActiveExecution();

  const totalIncidentsAnalyzed = scopedHistory.filter(
    (e) => e.stages.rootCauseAnalysis.status === 'COMPLETED'
  ).length;
  const successfulRepairs = scopedHistory.filter(
    (e) =>
      e.overallStatus === 'COMPLETED' &&
      (e.stages.recoveryVerification.status === 'SUCCESSFUL' ||
        e.stages.autoRepair.status === 'COMPLETED')
  ).length;
  const failedRepairs = scopedHistory.filter(
    (e) =>
      e.overallStatus === 'FAILED' ||
      e.stages.autoRepair.status === 'FAILED' ||
      e.stages.recoveryVerification.status === 'FAILED'
  ).length;

  let runtimeStatus: HawkeyeStatusSnapshot['runtimeStatus'] = 'IDLE';
  if (!config.enabled) {
    runtimeStatus = cancellingFlag ? 'CANCELLING' : 'DISABLED';
  } else if (cancellingFlag) {
    runtimeStatus = 'CANCELLING';
  } else if (active) {
    runtimeStatus = 'RUNNING';
  }

  let currentActivity = 'Standing by for crash incidents and URL reports.';
  if (!config.enabled) {
    currentActivity = 'Disabled — automated root cause analysis, debugging, and auto-repair are paused.';
  } else if (active) {
    const targetLabel = active.websiteUrl || active.incidentId || active.executionId;
    currentActivity = `Executing ${formatStageLabel(active.currentStage)} for ${targetLabel}`;
  } else if (scopedHistory[0]) {
    currentActivity = `Last: ${scopedHistory[0].resultSummary}`;
  }

  return {
    agentId: 'HAWKEYE_AGENT',
    agentName: 'HAWKEYE',
    fullName: 'Intelligent Root Cause Analysis, Debugging & Autonomous Repair Agent',
    description: HAWKEYE_DESCRIPTION,
    enabled: config.enabled,
    runtimeStatus,
    currentActivity,
    lastExecutionAt: scopedHistory[0]?.completedAt ?? scopedHistory[0]?.startedAt ?? null,
    metrics: {
      totalIncidentsAnalyzed,
      successfulRepairs,
      failedRepairs,
    },
    config: { ...config },
    activeExecution: active ?? null,
    history: scopedHistory.slice(0, 30),
  };
}

function formatStageLabel(stage: HawkeyeStageKey): string {
  switch (stage) {
    case 'ROOT_CAUSE_ANALYSIS':
      return 'Stage 1: Root Cause Analysis';
    case 'AI_DEBUGGING':
      return 'Stage 2: AI Debugging';
    case 'REPAIR_PLANNING':
      return 'Stage 2b: Repair Planning';
    case 'AUTHORIZATION_CHECK':
      return 'Authorization & Safety Check';
    case 'AUTO_REPAIR':
      return 'Stage 3: Auto-Repair Execution';
    case 'RECOVERY_VERIFICATION':
      return 'Recovery Verification';
    case 'DONE':
      return 'Completed';
  }
}

function broadcastHawkeyeState(mode: OperatingMode, extra?: Record<string, unknown>): void {
  const snapshot = getHawkeyeStatus(mode);
  publishStreamEvent('hawkeye_state_updated', mode, {
    enabled: snapshot.enabled,
    runtimeStatus: snapshot.runtimeStatus,
    currentActivity: snapshot.currentActivity,
    metrics: snapshot.metrics,
    ...(extra ?? {}),
  });
}

function broadcastHawkeyeExecution(record: HawkeyeExecutionRecord): void {
  publishStreamEvent('hawkeye_execution_progress', record.mode, {
    executionId: record.executionId,
    incidentId: record.incidentId,
    websiteUrl: record.websiteUrl,
    overallStatus: record.overallStatus,
    currentStage: record.currentStage,
    stages: record.stages,
    resultSummary: record.resultSummary,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    error: record.error,
  });
}

/**
 * Enables or disables HAWKEYE at the backend orchestration level.
 * When disabled:
 * - Immediately stops accepting new automated tasks.
 * - Safely cancels any active execution if cancelActive !== false.
 * - Retains all completed incidents, fix history, and activity records.
 */
export function setHawkeyeEnabled(params: {
  enabled: boolean;
  actor: string;
  role: 'admin' | 'engineer' | 'viewer';
  mode: OperatingMode;
  cancelActive?: boolean;
}): HawkeyeStatusSnapshot {
  if (params.role === 'viewer') {
    throw new Error('Authorization denied: Viewer role cannot toggle HAWKEYE operational state.');
  }
  const state = sentinelStore.getState();
  const now = new Date().toISOString();
  state.hawkeyeConfig.enabled = params.enabled;
  state.hawkeyeConfig.updatedAt = now;
  state.hawkeyeConfig.updatedBy = params.actor;

  let cancelledCount = 0;
  if (!params.enabled && params.cancelActive !== false) {
    for (const [execId] of activeControllers) {
      if (cancelHawkeyeExecution(execId, params.actor, 'HAWKEYE disabled by operator')) {
        cancelledCount += 1;
      }
    }
  }

  if (state.hawkeyeConfig.activityLoggingEnabled) {
    sentinelStore.addAudit({
      actor: params.actor,
      role: params.role,
      action: params.enabled ? 'ENABLE_HAWKEYE' : 'DISABLE_HAWKEYE',
      targetId: 'HAWKEYE_AGENT',
      mode: params.mode,
      status: 'SUCCESS',
      details: params.enabled
        ? 'Enabled HAWKEYE unified RCA, AI Debugging & Auto-Repair agent.'
        : `Disabled HAWKEYE unified agent.${cancelledCount > 0 ? ` Safely cancelled ${cancelledCount} active run(s).` : ''}`,
    });
  }

  sentinelStore.save();
  publishStreamEvent('agent_status', params.mode, {
    incidentId: 'SYSTEM',
    agent: 'HAWKEYE_AGENT',
    status: params.enabled ? 'COMPLETED' : 'SKIPPED',
    startedAt: now,
    completedAt: now,
    outputSummary: params.enabled
      ? 'HAWKEYE enabled and listening for crash incidents and URL reports.'
      : 'HAWKEYE disabled by operator; automated investigations and repairs paused.',
  });
  broadcastHawkeyeState(params.mode);
  return getHawkeyeStatus(params.mode);
}

export function updateHawkeyeConfig(params: {
  patch: Partial<Omit<HawkeyeConfig, 'updatedAt' | 'updatedBy'>>;
  actor: string;
  role: 'admin' | 'engineer' | 'viewer';
  mode: OperatingMode;
}): HawkeyeStatusSnapshot {
  if (params.role === 'viewer') {
    throw new Error('Authorization denied: Viewer role cannot modify HAWKEYE configuration.');
  }
  const state = sentinelStore.getState();
  const cfg = state.hawkeyeConfig;
  const p = params.patch;

  if (typeof p.enabled === 'boolean' && p.enabled !== cfg.enabled) {
    setHawkeyeEnabled({
      enabled: p.enabled,
      actor: params.actor,
      role: params.role,
      mode: params.mode,
      cancelActive: true,
    });
  }
  if (typeof p.autoInvestigateIncidents === 'boolean') {
    cfg.autoInvestigateIncidents = p.autoInvestigateIncidents;
  }
  if (typeof p.autoRepairAuthorizedWebsites === 'boolean') {
    cfg.autoRepairAuthorizedWebsites = p.autoRepairAuthorizedWebsites;
  }
  if (Array.isArray(p.allowedRepairOperations)) {
    cfg.allowedRepairOperations = p.allowedRepairOperations as AuthorizedRecoveryOperation[];
  }
  if (typeof p.maxRepairAttempts === 'number') {
    cfg.maxRepairAttempts = Math.max(1, Math.min(5, Math.round(p.maxRepairAttempts)));
  }
  if (typeof p.repairTimeoutSec === 'number') {
    cfg.repairTimeoutSec = Math.max(10, Math.min(300, Math.round(p.repairTimeoutSec)));
  }
  if (typeof p.autoRollbackOnFailure === 'boolean') {
    cfg.autoRollbackOnFailure = p.autoRollbackOnFailure;
  }
  if (typeof p.monitoringIntegration === 'string' && p.monitoringIntegration.trim()) {
    cfg.monitoringIntegration = p.monitoringIntegration.trim().slice(0, 140);
  }
  if (typeof p.deploymentIntegration === 'string' && p.deploymentIntegration.trim()) {
    cfg.deploymentIntegration = p.deploymentIntegration.trim().slice(0, 140);
  }
  if (typeof p.activityLoggingEnabled === 'boolean') {
    cfg.activityLoggingEnabled = p.activityLoggingEnabled;
  }

  cfg.updatedAt = new Date().toISOString();
  cfg.updatedBy = params.actor;

  if (cfg.activityLoggingEnabled) {
    sentinelStore.addAudit({
      actor: params.actor,
      role: params.role,
      action: 'UPDATE_HAWKEYE_CONFIG',
      targetId: 'HAWKEYE_AGENT',
      mode: params.mode,
      status: 'SUCCESS',
      details: `Updated HAWKEYE settings (enabled=${cfg.enabled}, autoInvestigate=${cfg.autoInvestigateIncidents}, autoRepair=${cfg.autoRepairAuthorizedWebsites}, maxAttempts=${cfg.maxRepairAttempts}, timeout=${cfg.repairTimeoutSec}s).`,
    });
  }
  sentinelStore.save();
  broadcastHawkeyeState(params.mode);
  return getHawkeyeStatus(params.mode);
}

export function cancelHawkeyeExecution(
  executionId: string | undefined,
  actor: string,
  reason = 'Cancelled by operator'
): boolean {
  const state = sentinelStore.getState();
  const target = executionId
    ? state.hawkeyeExecutions.find((e) => e.executionId === executionId && e.overallStatus === 'RUNNING')
    : state.hawkeyeExecutions.find((e) => e.overallStatus === 'RUNNING');

  if (!target) return false;

  cancellingFlag = true;
  const controller = activeControllers.get(target.executionId);
  if (controller) {
    controller.abort(new Error(reason));
    activeControllers.delete(target.executionId);
  }
  for (const [k, v] of activeTargetKeys.entries()) {
    if (v === target.executionId) activeTargetKeys.delete(k);
  }

  const now = new Date().toISOString();
  target.overallStatus = 'CANCELLED';
  target.completedAt = now;
  target.error = reason;
  target.resultSummary = `Execution cancelled: ${reason}`;

  // Mark any in-progress / pending stages as CANCELLED
  for (const stage of Object.values(target.stages)) {
    if (
      stage.status === 'IN_PROGRESS' ||
      stage.status === 'EXECUTING' ||
      stage.status === 'WAITING' ||
      stage.status === 'PENDING' ||
      stage.status === 'IDLE'
    ) {
      stage.status = 'CANCELLED';
      stage.completedAt = stage.completedAt ?? now;
      stage.error = stage.error ?? reason;
    }
  }

  if (state.hawkeyeConfig.activityLoggingEnabled) {
    sentinelStore.addAudit({
      actor,
      role: 'engineer',
      action: 'CANCEL_HAWKEYE_EXECUTION',
      targetId: target.executionId,
      mode: target.mode,
      status: 'SUCCESS',
      details: `Cancelled HAWKEYE execution ${target.executionId} (${reason}).`,
    });
  }
  cancellingFlag = false;
  sentinelStore.save();
  broadcastHawkeyeExecution(target);
  broadcastHawkeyeState(target.mode);
  return true;
}

// ---------------------------------------------------------------------------
// Helpers for Coordinated Website Crash Recovery inside HAWKEYE
// ---------------------------------------------------------------------------

export interface WebsiteHawkeyeHandle {
  execution: HawkeyeExecutionRecord;
  signal: AbortSignal;
  updateStage: (
    stageKey: keyof HawkeyeExecutionStages,
    currentStage: HawkeyeStageKey,
    patch: Partial<HawkeyeStageRecord>,
    summary?: string
  ) => void;
  finalize: (params: {
    overallStatus: HawkeyeExecutionRecord['overallStatus'];
    resultSummary: string;
    rollbackRecommended?: boolean;
    error?: string | null;
    attemptsUsed?: number;
  }) => void;
}

/**
 * Starts a tracked HAWKEYE execution record for a Website URL crash investigation.
 * Returns null if HAWKEYE is disabled (never runs automated workflows when disabled).
 */
export function startHawkeyeWebsiteExecution(params: {
  incidentId: string | null;
  websiteUrl: string;
  mode: OperatingMode;
  actor: string;
  triggerSource?: HawkeyeExecutionRecord['triggerSource'];
}): WebsiteHawkeyeHandle | null {
  const cfg = getHawkeyeConfig();
  if (!cfg.enabled) {
    return null;
  }

  const targetKey = `web:${params.websiteUrl.toLowerCase()}`;
  const existingExecId = activeTargetKeys.get(targetKey);
  if (existingExecId) {
    throw new Error(
      `HAWKEYE is already executing an investigation for ${params.websiteUrl} (execution ${existingExecId}). Wait for completion or cancel the active run.`
    );
  }

  const executionId = `hawk_${crypto.randomBytes(5).toString('hex')}`;
  const now = new Date().toISOString();
  const controller = new AbortController();
  activeControllers.set(executionId, controller);
  activeTargetKeys.set(targetKey, executionId);

  const execution: HawkeyeExecutionRecord = {
    executionId,
    incidentId: params.incidentId,
    websiteUrl: params.websiteUrl,
    mode: params.mode,
    triggerSource: params.triggerSource ?? 'WEBSITE_URL_ANALYZER',
    actor: params.actor,
    overallStatus: 'RUNNING',
    currentStage: 'ROOT_CAUSE_ANALYSIS',
    startedAt: now,
    completedAt: null,
    attemptsUsed: 0,
    stages: createInitialHawkeyeStages(),
    resultSummary: `Investigating website crash at ${params.websiteUrl}...`,
    rollbackRecommended: false,
    repairId: null,
    error: null,
  };

  sentinelStore.getState().hawkeyeExecutions.unshift(execution);
  sentinelStore.save();
  broadcastHawkeyeExecution(execution);
  broadcastHawkeyeState(params.mode);

  return {
    execution,
    signal: controller.signal,
    updateStage(stageKey, currentStage, patch, summary) {
      if (execution.overallStatus === 'CANCELLED') return;
      const stage = execution.stages[stageKey];
      Object.assign(stage, patch);
      execution.currentStage = currentStage;
      if (summary) execution.resultSummary = summary;
      sentinelStore.save();
      broadcastHawkeyeExecution(execution);
      broadcastHawkeyeState(params.mode);
    },
    finalize(finalParams) {
      activeControllers.delete(executionId);
      activeTargetKeys.delete(targetKey);
      if (execution.overallStatus === 'CANCELLED') return;
      const doneAt = new Date().toISOString();
      execution.overallStatus = finalParams.overallStatus;
      execution.currentStage = 'DONE';
      execution.completedAt = doneAt;
      execution.resultSummary = finalParams.resultSummary;
      execution.rollbackRecommended = Boolean(finalParams.rollbackRecommended);
      execution.error = finalParams.error ?? null;
      if (typeof finalParams.attemptsUsed === 'number') {
        execution.attemptsUsed = finalParams.attemptsUsed;
      }
      sentinelStore.save();
      broadcastHawkeyeExecution(execution);
      broadcastHawkeyeState(params.mode);
    },
  };
}

// ---------------------------------------------------------------------------
// SEQUENTIAL AUTOMATIC INTERNAL WORKFLOW FOR TRACKED INCIDENTS
// Stage 1: Root Cause Analysis -> Stage 2: AI Debugging -> Repair Planning
// -> Authorization & Safety Gate -> Stage 3: Auto-Repair & Verification
// ---------------------------------------------------------------------------

export async function runHawkeyeIncidentWorkflow(params: {
  incidentId: string;
  actor: string;
  triggerSource?: HawkeyeExecutionRecord['triggerSource'];
}): Promise<{
  execution: HawkeyeExecutionRecord;
  incident: Incident;
  repair: RepairRecord | null;
}> {
  const state = sentinelStore.getState();
  const cfg = state.hawkeyeConfig;

  if (!cfg.enabled) {
    throw new Error(
      'HAWKEYE is currently disabled. Enable HAWKEYE in the AI Agent Control Center or HAWKEYE Configuration to run automated analysis, debugging, and repair workflows.'
    );
  }

  const incident = state.incidents.find((i) => i.id === params.incidentId);
  if (!incident) {
    throw new Error(`Incident ${params.incidentId} not found.`);
  }

  const targetKey = `inc:${incident.id}`;
  const existingExecId = activeTargetKeys.get(targetKey);
  if (existingExecId) {
    throw new Error(
      `HAWKEYE is already running on incident ${incident.id} (execution ${existingExecId}). Duplicate execution blocked.`
    );
  }

  const executionId = `hawk_${crypto.randomBytes(5).toString('hex')}`;
  const startedAt = new Date().toISOString();
  const controller = new AbortController();
  activeControllers.set(executionId, controller);
  activeTargetKeys.set(targetKey, executionId);

  const execution: HawkeyeExecutionRecord = {
    executionId,
    incidentId: incident.id,
    websiteUrl: null,
    mode: incident.mode,
    triggerSource: params.triggerSource ?? 'HAWKEYE_WORKSPACE',
    actor: params.actor,
    overallStatus: 'RUNNING',
    currentStage: 'ROOT_CAUSE_ANALYSIS',
    startedAt,
    completedAt: null,
    attemptsUsed: 0,
    stages: createInitialHawkeyeStages(),
    resultSummary: `Starting HAWKEYE Stage 1 (Root Cause Analysis) for ${incident.id}...`,
    rollbackRecommended: false,
    repairId: incident.repairId,
    error: null,
  };

  state.hawkeyeExecutions.unshift(execution);
  sentinelStore.save();
  broadcastHawkeyeExecution(execution);
  broadcastHawkeyeState(incident.mode);

  const ensureNotCancelled = () => {
    if (controller.signal.aborted || !isHawkeyeEnabled()) {
      throw new Error('HAWKEYE_CANCELLED: Execution stopped because HAWKEYE was disabled or cancelled.');
    }
  };

  let repair: RepairRecord | null = null;

  try {
    // ---- STAGE 1: ROOT CAUSE ANALYSIS ----
    execution.currentStage = 'ROOT_CAUSE_ANALYSIS';
    execution.stages.rootCauseAnalysis = {
      status: 'IN_PROGRESS',
      startedAt: new Date().toISOString(),
      completedAt: null,
      summary: `Analyzing incident ${incident.id} logs and stack trace...`,
      error: null,
    };
    execution.resultSummary = `Stage 1 (Root Cause Analysis) running for ${incident.id}...`;
    broadcastHawkeyeExecution(execution);
    broadcastHawkeyeState(incident.mode);

    let rcaConfidence = 0;
    try {
      const rcaRes = await runRootCauseAnalysisAgent(incident.id);
      rcaConfidence = rcaRes.rca.confidenceScore;

      // Capture Learning Agent support (populated during RCA or queried directly if not present)
      if (!incident.learningRecommendation) {
        try {
          learningAgent.syncSentinelIncident(incident);
          incident.learningRecommendation = await learningAgent.analyzeIncidentForHawkeye({
            incidentId: incident.id,
            mode: incident.mode,
            allowedOperations: cfg.allowedRepairOperations,
            currentDiagnosticEvidence: rcaRes.rca.primaryRootCause,
            useModelRefinement: false,
          });
        } catch {
          // Non-fatal; HAWKEYE proceeds on current diagnostic evidence
        }
      }
      execution.learningSupport = incident.learningRecommendation ?? null;
      const learningSummary =
        execution.learningSupport?.learningEnabled && execution.learningSupport.hasHistoricalEvidence
          ? ` | Learning Agent matched ${execution.learningSupport.similarIncidentsCount} historical incident(s).`
          : '';

      execution.stages.rootCauseAnalysis = {
        status: 'COMPLETED',
        startedAt: execution.stages.rootCauseAnalysis.startedAt,
        completedAt: new Date().toISOString(),
        summary: `${rcaRes.rca.primaryRootCause.slice(0, 160)} (${rcaConfidence}% confidence)${learningSummary}`,
        error: null,
      };
      execution.resultSummary = `Stage 1 complete (${rcaConfidence}% confidence).${learningSummary} Advancing to AI Debugging...`;
      broadcastHawkeyeExecution(execution);
    } catch (rcaErr) {
      const msg = rcaErr instanceof Error ? rcaErr.message : String(rcaErr);
      execution.stages.rootCauseAnalysis = {
        status: 'FAILED',
        startedAt: execution.stages.rootCauseAnalysis.startedAt,
        completedAt: new Date().toISOString(),
        summary: 'Root Cause Analysis failed; halting before unsupported repair.',
        error: msg,
      };
      execution.stages.aiDebugging.status = 'SKIPPED';
      execution.stages.repairPlanning.status = 'SKIPPED';
      execution.stages.autoRepair.status = 'SKIPPED';
      execution.stages.recoveryVerification.status = 'SKIPPED';
      execution.overallStatus = 'FAILED';
      execution.currentStage = 'DONE';
      execution.completedAt = new Date().toISOString();
      execution.error = msg;
      execution.resultSummary = `Halted at Stage 1 (Root Cause Analysis): ${msg}`;
      sentinelStore.save();
      broadcastHawkeyeExecution(execution);
      broadcastHawkeyeState(incident.mode);
      throw new Error(`HAWKEYE halted at Stage 1 (Root Cause Analysis): ${msg}`);
    }

    ensureNotCancelled();

    // ---- STAGE 2: AI DEBUGGING ----
    execution.currentStage = 'AI_DEBUGGING';
    execution.stages.aiDebugging = {
      status: 'IN_PROGRESS',
      startedAt: new Date().toISOString(),
      completedAt: null,
      summary: `Synthesizing targeted code fix and debugging commands for ${incident.id}...`,
      error: null,
    };
    execution.resultSummary = `Stage 2 (AI Debugging) generating verified code patch for ${incident.id}...`;
    broadcastHawkeyeExecution(execution);
    broadcastHawkeyeState(incident.mode);

    try {
      const debugRes = await runDebuggingAgent(incident.id);
      repair = debugRes.repair;
      execution.repairId = repair.id;
      execution.stages.aiDebugging = {
        status: 'COMPLETED',
        startedAt: execution.stages.aiDebugging.startedAt,
        completedAt: new Date().toISOString(),
        summary: `Generated patch ${repair.id} targeting ${debugRes.debugging.problematicCodeLocation}.`,
        error: null,
      };
      broadcastHawkeyeExecution(execution);
    } catch (debugErr) {
      const msg = debugErr instanceof Error ? debugErr.message : String(debugErr);
      execution.stages.aiDebugging = {
        status: 'FAILED',
        startedAt: execution.stages.aiDebugging.startedAt,
        completedAt: new Date().toISOString(),
        summary: 'AI Debugging could not produce a valid repair plan; halting safely.',
        error: msg,
      };
      execution.stages.repairPlanning.status = 'SKIPPED';
      execution.stages.autoRepair.status = 'SKIPPED';
      execution.stages.recoveryVerification.status = 'SKIPPED';
      execution.overallStatus = 'FAILED';
      execution.currentStage = 'DONE';
      execution.completedAt = new Date().toISOString();
      execution.error = msg;
      execution.resultSummary = `Halted at Stage 2 (AI Debugging): ${msg}`;
      sentinelStore.save();
      broadcastHawkeyeExecution(execution);
      broadcastHawkeyeState(incident.mode);
      throw new Error(`HAWKEYE halted at Stage 2 (AI Debugging): ${msg}`);
    }

    ensureNotCancelled();

    // ---- STAGE 2B: REPAIR PLANNING & AUTHORIZATION / SAFETY CHECK ----
    execution.currentStage = 'REPAIR_PLANNING';
    const planStart = new Date().toISOString();
    execution.stages.repairPlanning = {
      status: 'IN_PROGRESS',
      startedAt: planStart,
      completedAt: null,
      summary: 'Validating repair eligibility, safety guardrails, and recoverable backup snapshot...',
      error: null,
    };
    broadcastHawkeyeExecution(execution);

    if (!repair.eligible) {
      execution.stages.repairPlanning = {
        status: 'FAILED',
        startedAt: planStart,
        completedAt: new Date().toISOString(),
        summary: repair.eligibilityReason,
        error: repair.eligibilityReason,
      };
      execution.stages.autoRepair = {
        status: 'SKIPPED',
        startedAt: null,
        completedAt: new Date().toISOString(),
        summary: 'Blocked by safety policy; manual engineering review required.',
        error: repair.eligibilityReason,
      };
      execution.stages.recoveryVerification.status = 'SKIPPED';
      execution.overallStatus = 'BLOCKED';
      execution.currentStage = 'DONE';
      execution.completedAt = new Date().toISOString();
      execution.resultSummary = `Repair ${repair.id} blocked by safety policy: ${repair.eligibilityReason}`;
      sentinelStore.save();
      broadcastHawkeyeExecution(execution);
      broadcastHawkeyeState(incident.mode);
      return { execution, incident, repair };
    }

    execution.stages.repairPlanning = {
      status: 'COMPLETED',
      startedAt: planStart,
      completedAt: new Date().toISOString(),
      summary: `Repair plan ${repair.id} validated (backup ${repair.backupId}, files: ${repair.filesAffected.join(', ')}).`,
      error: null,
    };
    broadcastHawkeyeExecution(execution);

    ensureNotCancelled();

    // ---- STAGE 3: AUTO-REPAIR SANDBOX EXECUTION & RECOVERY VERIFICATION ----
    execution.currentStage = 'AUTO_REPAIR';
    execution.attemptsUsed = 1;
    const repairStart = new Date().toISOString();
    execution.stages.autoRepair = {
      status: 'EXECUTING',
      startedAt: repairStart,
      completedAt: null,
      summary: `Applying ${repair.id} in isolated sandbox and executing syntax/safety checks...`,
      error: null,
    };
    execution.stages.recoveryVerification = {
      status: 'IN_PROGRESS',
      startedAt: repairStart,
      completedAt: null,
      summary: 'Running Recovery Verification isolated sandbox suite...',
      error: null,
    };
    execution.resultSummary = `Stage 3 (Auto-Repair & Sandbox Verification) running for ${repair.id}...`;
    broadcastHawkeyeExecution(execution);
    broadcastHawkeyeState(incident.mode);

    const tested = await runSandboxTestsAction(repair.id, params.actor);
    repair = tested.repair;
    const passed = tested.testResult.overallStatus === 'PASSED';
    const doneAt = new Date().toISOString();

    if (passed) {
      execution.stages.autoRepair = {
        status: 'WAITING',
        startedAt: repairStart,
        completedAt: doneAt,
        summary: `Sandbox patch ${repair.id} passed (${tested.testResult.checks.length}/${tested.testResult.checks.length} checks). Awaiting explicit human approval for staging/production deployment.`,
        error: null,
      };
      execution.stages.recoveryVerification = {
        status: 'SUCCESSFUL',
        startedAt: repairStart,
        completedAt: doneAt,
        summary: tested.testResult.comparisonWithOriginalError,
        error: null,
      };
      execution.overallStatus = 'AWAITING_APPROVAL';
      execution.currentStage = 'DONE';
      execution.completedAt = doneAt;
      execution.resultSummary = `HAWKEYE completed RCA -> Debugging -> Sandbox Verification for ${incident.id} (${repair.id} ready for approval).`;
    } else {
      execution.stages.autoRepair = {
        status: 'FAILED',
        startedAt: repairStart,
        completedAt: doneAt,
        summary: `Sandbox verification failed for ${repair.id}. Deployment blocked.`,
        error: tested.testResult.comparisonWithOriginalError,
      };
      execution.stages.recoveryVerification = {
        status: 'FAILED',
        startedAt: repairStart,
        completedAt: doneAt,
        summary: tested.testResult.comparisonWithOriginalError,
        error: 'One or more isolated sandbox checks failed.',
      };
      execution.overallStatus = 'FAILED';
      execution.currentStage = 'DONE';
      execution.completedAt = doneAt;
      execution.rollbackRecommended = true;
      execution.error = tested.testResult.comparisonWithOriginalError;
      execution.resultSummary = `HAWKEYE blocked repair ${repair.id}: sandbox checks failed. Rollback / manual review recommended.`;
    }

    upsertFixHistoryFromIncident(incident, repair);
    sentinelStore.save();
    broadcastHawkeyeExecution(execution);
    broadcastHawkeyeState(incident.mode);

    return { execution, incident, repair };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('HAWKEYE_CANCELLED')) {
      cancelHawkeyeExecution(executionId, params.actor, msg);
    }
    throw err;
  } finally {
    activeControllers.delete(executionId);
    activeTargetKeys.delete(targetKey);
  }
}
