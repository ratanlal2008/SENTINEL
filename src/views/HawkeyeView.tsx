import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Crosshair,
  FileText,
  GitBranch,
  Globe,
  HelpCircle,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type {
  AuthorizedRecoveryOperation,
  HawkeyeConfig,
  HawkeyeExecutionRecord,
  Incident,
  RepairMode,
  RepairRecord,
} from '../shared/types';
import { ConfirmDialog, IncidentStatusLabel, SeverityLabel } from '../components/StatusText';
import { HistoricalIncidentComparison } from '../components/HistoricalIncidentComparison';
import { persistFixHistoryToFirestore, persistIncidentToFirestore } from '../lib/firestoreSync';
import { AuthorizedWebsitesPanel } from '../components/AuthorizedWebsitesPanel';

type ConfirmAction =
  | null
  | { type: 'approve'; repairId: string }
  | { type: 'staging'; repairId: string }
  | { type: 'production'; repairId: string }
  | { type: 'rollback'; repairId: string };

type WorkflowVisualState = 'Completed' | 'In Progress' | 'Approval Required' | 'Failed' | 'Waiting';

interface WorkflowStepItem {
  number: number;
  title: string;
  state: WorkflowVisualState;
  detail: string;
}

const ALL_RECOVERY_OPERATIONS: Array<{ id: AuthorizedRecoveryOperation; label: string }> = [
  { id: 'RESTART_SERVICE', label: 'Restart Service' },
  { id: 'RESTART_CONTAINER', label: 'Restart Container' },
  { id: 'ROLLBACK_DEPLOYMENT', label: 'Rollback Deployment' },
  { id: 'CLEAR_CACHE', label: 'Clear Cache' },
  { id: 'RESTORE_CONFIGURATION', label: 'Restore Configuration' },
  { id: 'SCALE_INSTANCE', label: 'Scale Instance' },
  { id: 'TRIGGER_RECOVERY_WEBHOOK', label: 'Trigger Recovery Webhook' },
  { id: 'CREATE_GITHUB_FIX_BRANCH', label: 'Create GitHub Fix Branch' },
];

function WorkflowStateIcon({ state }: { state: WorkflowVisualState }) {
  if (state === 'Completed') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
  if (state === 'In Progress') return <Loader2 className="w-4 h-4 text-[#16B9F4] animate-spin shrink-0" />;
  if (state === 'Failed') return <XCircle className="w-4 h-4 text-red-400 shrink-0" />;
  if (state === 'Approval Required') return <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />;
  return <Clock className="w-4 h-4 text-[#64748B] shrink-0" />;
}

function workflowStateTone(state: WorkflowVisualState): string {
  if (state === 'Completed') return 'text-emerald-400';
  if (state === 'In Progress') return 'text-[#16B9F4]';
  if (state === 'Failed') return 'text-red-400';
  if (state === 'Approval Required') return 'text-amber-300';
  return 'text-[#64748B]';
}

export const HawkeyeView: React.FC = () => {
  const {
    operatingMode,
    selectedIncidentId,
    setSelectedIncidentId,
    settings,
    refreshSettings,
    hawkeyeStatus,
    refreshHawkeyeStatus,
    toggleHawkeyeEnabled,
    userRole,
    dataRevision,
    bumpRevision,
    setActiveNav,
    showToast,
  } = useSentinel();

  const [activeTab, setActiveTab] = useState<'pipeline' | 'authorized-websites' | 'configuration'>('pipeline');
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [repairs, setRepairs] = useState<RepairRecord[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [websiteUrlInput, setWebsiteUrlInput] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Calm collapsible technical sections
  const [rcaOpen, setRcaOpen] = useState(true);
  const [debugOpen, setDebugOpen] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [learningOpen, setLearningOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Configuration form state synced with real backend HawkeyeConfig
  const [configDraft, setConfigDraft] = useState<Omit<HawkeyeConfig, 'updatedAt' | 'updatedBy'> | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  const upsertLocalIncident = (updated: Incident) => {
    setIncidents((prev) =>
      prev.some((i) => i.id === updated.id)
        ? prev.map((i) => (i.id === updated.id ? updated : i))
        : [updated, ...prev]
    );
  };

  const upsertLocalRepair = (updated: RepairRecord) => {
    setRepairs((prev) =>
      prev.some((r) => r.id === updated.id)
        ? prev.map((r) => (r.id === updated.id ? updated : r))
        : [updated, ...prev]
    );
  };

  const loadData = async () => {
    try {
      const [incRes, repRes] = await Promise.all([
        sentinelApi.getIncidents(operatingMode),
        sentinelApi.getFixes(operatingMode),
      ]);
      setIncidents(incRes.items);
      setRepairs(repRes.items);
      if ((!selectedIncidentId || !incRes.items.some((i) => i.id === selectedIncidentId)) && incRes.items[0]) {
        setSelectedIncidentId(incRes.items[0].id);
      }
    } catch (err) {
      setActionBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to load HAWKEYE workspace state.',
      });
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operatingMode, dataRevision]);

  useEffect(() => {
    if (hawkeyeStatus?.config) {
      const { updatedAt: _u, updatedBy: _b, ...editable } = hawkeyeStatus.config;
      setConfigDraft(editable);
    }
  }, [hawkeyeStatus?.config]);

  const enabled = hawkeyeStatus?.enabled ?? true;
  const runtimeStatus = hawkeyeStatus?.runtimeStatus ?? (enabled ? 'IDLE' : 'DISABLED');
  const activeRepairMode = settings?.defaultRepairMode ?? 'SANDBOX_AUTO_REPAIR';

  const currentIncident = incidents.find((i) => i.id === selectedIncidentId) ?? incidents[0] ?? null;
  const currentRepair = currentIncident
    ? repairs.find((r) => r.id === currentIncident.repairId || r.incidentId === currentIncident.id) ?? null
    : null;

  const latestExecution: HawkeyeExecutionRecord | null =
    hawkeyeStatus?.activeExecution ??
    (currentIncident
      ? hawkeyeStatus?.history.find((h) => h.incidentId === currentIncident.id) ?? hawkeyeStatus?.history[0] ?? null
      : hawkeyeStatus?.history[0] ?? null);

  // Build 6-step investigation workflow strictly from real incident, repair & execution state
  const workflowSteps: WorkflowStepItem[] = (() => {
    const rcaStage = latestExecution?.stages.rootCauseAnalysis;
    const dbgStage = latestExecution?.stages.aiDebugging;
    const planStage = latestExecution?.stages.repairPlanning;
    const autoStage = latestExecution?.stages.autoRepair;
    const verStage = latestExecution?.stages.recoveryVerification;

    const step1: WorkflowStepItem = {
      number: 1,
      title: 'Incident Detection',
      state: currentIncident ? 'Completed' : 'Waiting',
      detail: currentIncident
        ? `${currentIncident.id} captured on ${currentIncident.service}`
        : 'Select or ingest an incident',
    };

    const step2State: WorkflowVisualState =
      busyAction === 'analyze' || busyAction === 'hawkeye-pipeline' || rcaStage?.status === 'IN_PROGRESS'
        ? 'In Progress'
        : rcaStage?.status === 'FAILED'
          ? 'Failed'
          : currentIncident?.rca
            ? 'Completed'
            : 'Waiting';
    const step2: WorkflowStepItem = {
      number: 2,
      title: 'Root Cause Analysis',
      state: step2State,
      detail: currentIncident?.rca
        ? `${currentIncident.rca.confidenceScore}% confidence (${currentIncident.rca.modelUsed})`
        : 'Awaiting Stage 1 RCA',
    };

    const step3State: WorkflowVisualState =
      busyAction === 'generate' || dbgStage?.status === 'IN_PROGRESS'
        ? 'In Progress'
        : dbgStage?.status === 'FAILED'
          ? 'Failed'
          : currentIncident?.debugging
            ? 'Completed'
            : 'Waiting';
    const step3: WorkflowStepItem = {
      number: 3,
      title: 'Debugging',
      state: step3State,
      detail: currentIncident?.debugging
        ? currentIncident.debugging.problematicCodeLocation
        : 'Awaiting fix synthesis',
    };

    const step4State: WorkflowVisualState =
      planStage?.status === 'FAILED' || (currentRepair && !currentRepair.eligible)
        ? 'Failed'
        : currentRepair?.approvedAt
          ? 'Completed'
          : currentRepair?.testResult?.overallStatus === 'PASSED'
            ? 'Approval Required'
            : currentRepair
              ? 'In Progress'
              : 'Waiting';
    const step4: WorkflowStepItem = {
      number: 4,
      title: 'Safety & Authorization',
      state: step4State,
      detail: currentRepair?.approvedAt
        ? `Approved by ${currentRepair.approvedBy}`
        : currentRepair?.testResult?.overallStatus === 'PASSED'
          ? 'Sandbox passed — human approval required'
          : currentRepair
            ? currentRepair.eligibilityReason
            : 'Policy & ownership checks',
    };

    const step5State: WorkflowVisualState =
      busyAction === 'staging' || busyAction === 'production' || autoStage?.status === 'EXECUTING'
        ? 'In Progress'
        : autoStage?.status === 'FAILED' || currentRepair?.status === 'FAILED'
          ? 'Failed'
          : currentRepair?.appliedAt
            ? 'Completed'
            : currentRepair?.approvedAt
              ? 'Approval Required'
              : 'Waiting';
    const step5: WorkflowStepItem = {
      number: 5,
      title: 'Auto-Repair',
      state: step5State,
      detail: currentRepair?.appliedTarget
        ? `Applied to ${currentRepair.appliedTarget}`
        : currentRepair?.rolledBackAt
          ? 'Rolled back to snapshot'
          : 'Isolated repair execution',
    };

    const step6State: WorkflowVisualState =
      busyAction === 'test' || verStage?.status === 'IN_PROGRESS'
        ? 'In Progress'
        : currentRepair?.testResult?.overallStatus === 'FAILED' || verStage?.status === 'FAILED'
          ? 'Failed'
          : currentRepair?.status === 'VERIFIED' || verStage?.status === 'COMPLETED' || verStage?.status === 'SUCCESSFUL'
            ? 'Completed'
            : currentRepair?.testResult?.overallStatus === 'PASSED'
              ? 'Completed'
              : 'Waiting';
    const step6: WorkflowStepItem = {
      number: 6,
      title: 'Recovery Verification',
      state: step6State,
      detail: currentRepair?.testResult
        ? `Sandbox ${currentRepair.testResult.overallStatus.toLowerCase()}`
        : verStage?.summary || 'Post-repair health validation',
    };

    return [step1, step2, step3, step4, step5, step6];
  })();

  const handleToggleHawkeye = async () => {
    if (toggling) return;
    setToggling(true);
    try {
      await toggleHawkeyeEnabled(!enabled, true);
    } finally {
      setToggling(false);
    }
  };

  const handleCancelActive = async () => {
    if (!hawkeyeStatus?.activeExecution || cancelling) return;
    setCancelling(true);
    try {
      const res = await sentinelApi.cancelHawkeye(hawkeyeStatus.activeExecution.executionId);
      await refreshHawkeyeStatus();
      showToast(res.cancelled ? 'info' : 'error', res.cancelled ? 'Active HAWKEYE execution cancelled.' : 'No active execution found.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to cancel execution.');
    } finally {
      setCancelling(false);
    }
  };

  const handleRepairModeChange = async (mode: RepairMode) => {
    try {
      await sentinelApi.updateSettings({ defaultRepairMode: mode });
      await refreshSettings();
      const msg = `Repair policy mode updated to ${mode.replace(/_/g, ' ')}.`;
      setActionBanner({ type: 'info', message: msg });
      showToast('info', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update repair mode';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
    }
  };

  const handleRunHawkeyeIncident = async () => {
    if (!currentIncident) return;
    setBusyAction('hawkeye-pipeline');
    setActionBanner(null);
    try {
      const res = await sentinelApi.runHawkeye({
        incidentId: currentIncident.id,
        mode: operatingMode,
      });
      if (res.incident) {
        upsertLocalIncident(res.incident);
        void persistIncidentToFirestore(res.incident);
      }
      if (res.repair) {
        upsertLocalRepair(res.repair);
      }
      await refreshHawkeyeStatus();
      bumpRevision();
      setRcaOpen(true);
      setDebugOpen(true);
      const msg =
        res.execution?.resultSummary ??
        `HAWKEYE completed unified RCA, AI Debugging, and Sandbox Verification for ${currentIncident.id}.`;
      setActionBanner({ type: 'success', message: msg });
      showToast('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HAWKEYE pipeline execution failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
      await refreshHawkeyeStatus();
      bumpRevision();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunHawkeyeWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = websiteUrlInput.trim();
    if (!trimmed) {
      setActionBanner({ type: 'error', message: 'Enter a valid website URL (e.g. https://example.com) to run HAWKEYE URL investigation.' });
      return;
    }
    setBusyAction('hawkeye-url');
    setActionBanner(null);
    try {
      const res = await sentinelApi.runHawkeye({
        websiteUrl: trimmed,
        mode: operatingMode,
      });
      await refreshHawkeyeStatus();
      bumpRevision();
      const status = res.report?.overallStatus ?? 'COMPLETED';
      const msg = res.report
        ? `HAWKEYE scanned ${res.report.websiteUrl} — Status: ${status}. ${res.report.rootCauseReport.detectedProblem}`
        : `HAWKEYE completed URL investigation for ${trimmed}.`;
      setActionBanner({ type: status === 'Healthy' || status === 'Repaired' ? 'success' : 'info', message: msg });
      showToast('success', msg);
      setWebsiteUrlInput('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HAWKEYE website investigation failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAnalyzeRootCause = async () => {
    if (!currentIncident) return;
    setBusyAction('analyze');
    setActionBanner(null);
    try {
      const res = await sentinelApi.analyzeIncident(currentIncident.id);
      upsertLocalIncident(res.incident);
      void persistIncidentToFirestore(res.incident);
      await refreshHawkeyeStatus();
      bumpRevision();
      setRcaOpen(true);
      const msg = `HAWKEYE Stage 1 (Root Cause Analysis) completed for ${res.incident.id} (${res.rca.confidenceScore}% confidence).`;
      setActionBanner({ type: 'success', message: msg });
      showToast('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Root cause analysis failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
      bumpRevision();
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateFix = async () => {
    if (!currentIncident) return;
    setBusyAction('generate');
    setActionBanner(null);
    try {
      const res = await sentinelApi.generateFix(currentIncident.id);
      upsertLocalIncident(res.incident);
      upsertLocalRepair(res.repair);
      void persistIncidentToFirestore(res.incident);
      await refreshHawkeyeStatus();
      bumpRevision();
      setDebugOpen(true);
      const msg = `HAWKEYE Stage 2 (AI Debugging) generated fix ${res.repair.id}. Ready for isolated sandbox testing.`;
      setActionBanner({ type: 'success', message: msg });
      showToast('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fix generation failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
      bumpRevision();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBranch = async () => {
    if (!currentRepair) return;
    setBusyAction('branch');
    setActionBanner(null);
    try {
      const res = await sentinelApi.createBranch(currentRepair.id);
      upsertLocalRepair(res.repair);
      bumpRevision();
      setActionBanner({ type: res.githubCreated ? 'success' : 'info', message: res.message });
      showToast(res.githubCreated ? 'success' : 'info', res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Branch creation failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunTests = async () => {
    if (!currentRepair) return;
    setBusyAction('test');
    setActionBanner(null);
    try {
      const res = await sentinelApi.runTests(currentRepair.id);
      upsertLocalRepair(res.repair);
      bumpRevision();
      setSandboxOpen(true);
      const passed = res.testResult.overallStatus === 'PASSED';
      setActionBanner({
        type: passed ? 'success' : 'error',
        message: res.testResult.comparisonWithOriginalError,
      });
      showToast(passed ? 'success' : 'error', res.testResult.comparisonWithOriginalError);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sandbox test run failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setBusyAction(confirmAction.type);
    setActionBanner(null);
    try {
      if (confirmAction.type === 'approve') {
        const res = await sentinelApi.approveFix(confirmAction.repairId);
        upsertLocalRepair(res.repair);
        const msg = `Repair ${res.repair.id} approved through Human Approval Gate.`;
        setActionBanner({ type: 'success', message: msg });
        showToast('success', msg);
      } else if (confirmAction.type === 'staging') {
        const res = await sentinelApi.applyFix(confirmAction.repairId, 'STAGING', true);
        upsertLocalIncident(res.incident);
        upsertLocalRepair(res.repair);
        void persistIncidentToFirestore(res.incident);
        const histRes = await sentinelApi.getHistory({ mode: operatingMode });
        const matched = histRes.items.find((h) => h.incidentId === res.incident.id);
        if (matched) void persistFixHistoryToFirestore(matched);
        setActionBanner({ type: 'success', message: res.message });
        showToast('success', res.message);
      } else if (confirmAction.type === 'production') {
        const res = await sentinelApi.applyFix(confirmAction.repairId, 'PRODUCTION', true);
        upsertLocalIncident(res.incident);
        upsertLocalRepair(res.repair);
        void persistIncidentToFirestore(res.incident);
        const histRes = await sentinelApi.getHistory({ mode: operatingMode });
        const matched = histRes.items.find((h) => h.incidentId === res.incident.id);
        if (matched) void persistFixHistoryToFirestore(matched);
        setActionBanner({ type: 'success', message: res.message });
        showToast('success', res.message);
      } else if (confirmAction.type === 'rollback') {
        const res = await sentinelApi.rollbackFix(confirmAction.repairId, rollbackReason);
        upsertLocalIncident(res.incident);
        upsertLocalRepair(res.repair);
        void persistIncidentToFirestore(res.incident);
        setRollbackReason('');
        const msg = `Rolled back ${res.repair.id}. Backup restored and full history retained.`;
        setActionBanner({ type: 'info', message: msg });
        showToast('info', msg);
      }
      setConfirmAction(null);
      await refreshHawkeyeStatus();
      bumpRevision();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Repair operation failed';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const copyCommand = async (cmd: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1500);
    } catch {
      showToast('error', 'Clipboard copy unavailable');
    }
  };

  const toggleAllowedOp = (op: AuthorizedRecoveryOperation) => {
    setConfigDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.allowedRepairOperations.includes(op);
      const nextOps = exists
        ? prev.allowedRepairOperations.filter((item) => item !== op)
        : [...prev.allowedRepairOperations, op];
      return { ...prev, allowedRepairOperations: nextOps };
    });
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configDraft) return;
    setSavingConfig(true);
    setActionBanner(null);
    try {
      await sentinelApi.updateHawkeyeConfig(configDraft, operatingMode);
      await refreshHawkeyeStatus();
      bumpRevision();
      const msg = 'HAWKEYE configuration persisted to backend.';
      setActionBanner({ type: 'success', message: msg });
      showToast('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save HAWKEYE configuration';
      setActionBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setSavingConfig(false);
    }
  };

  const metrics = hawkeyeStatus?.metrics;

  return (
    <div className="space-y-6 pb-14">
      {/* HAWKEYE Overview Card */}
      <section className="surface-elevated p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                enabled
                  ? 'bg-[#16B9F4]/12 border-[#16B9F4]/30 text-[#16B9F4]'
                  : 'bg-amber-400/10 border-amber-400/25 text-amber-300'
              }`}
            >
              <Crosshair className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="text-[26px] sm:text-[28px] font-bold text-[#F1F5FA] tracking-tight leading-none">
                  HAWKEYE
                </h1>
                <span
                  data-testid="hawkeye-workspace-status"
                  className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${
                    runtimeStatus === 'RUNNING'
                      ? 'text-[#16B9F4]'
                      : runtimeStatus === 'DISABLED'
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      runtimeStatus === 'RUNNING'
                        ? 'bg-[#16B9F4] animate-pulse'
                        : runtimeStatus === 'DISABLED'
                          ? 'bg-amber-300'
                          : 'bg-emerald-400'
                    }`}
                  />
                  {runtimeStatus === 'RUNNING'
                    ? 'Running'
                    : runtimeStatus === 'DISABLED'
                      ? 'Disabled'
                      : runtimeStatus === 'CANCELLING'
                        ? 'Cancelling'
                        : 'Ready'}
                </span>
              </div>
              <p className="text-[14px] text-[#94A3B8] mt-1.5">
                Autonomous root cause analysis, debugging, and safety-gated recovery.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {hawkeyeStatus?.activeExecution && (
              <button
                type="button"
                onClick={handleCancelActive}
                disabled={cancelling || userRole === 'viewer'}
                className="h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/35 rounded-xl transition-colors cursor-pointer disabled:opacity-45"
              >
                <Square className="w-3.5 h-3.5" />
                {cancelling ? 'Cancelling...' : 'Cancel Active Run'}
              </button>
            )}

            <div className="surface-inset h-10 px-3.5 flex items-center gap-3">
              <span className="text-[13px] font-medium text-[#CBD5E1]">
                {enabled ? 'Agent Enabled' : 'Agent Disabled'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label="Toggle HAWKEYE Agent in Workspace"
                data-testid="hawkeye-workspace-toggle"
                disabled={toggling || userRole === 'viewer'}
                onClick={handleToggleHawkeye}
                className={`tactile-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 focus:outline-none focus:ring-2 focus:ring-[#16B9F4] disabled:opacity-45 ${
                  enabled ? 'bg-emerald-500' : 'bg-slate-700'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`tactile-switch-thumb pointer-events-none inline-block h-5 w-5 rounded-full bg-white ${
                    enabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Compact Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="surface-inset px-4 py-3">
            <div className="text-[12.5px] text-[#94A3B8]">Analyzed</div>
            <div className="text-[22px] font-bold text-[#F1F5FA] tabular-nums mt-0.5">
              {metrics?.totalIncidentsAnalyzed ?? 0}
            </div>
          </div>
          <div className="surface-inset px-4 py-3">
            <div className="text-[12.5px] text-[#94A3B8]">Successful Repairs</div>
            <div className="text-[22px] font-bold text-emerald-400 tabular-nums mt-0.5">
              {metrics?.successfulRepairs ?? 0}
            </div>
          </div>
          <div className="surface-inset px-4 py-3">
            <div className="text-[12.5px] text-[#94A3B8]">Failed Repairs</div>
            <div className="text-[22px] font-bold text-red-400 tabular-nums mt-0.5">
              {metrics?.failedRepairs ?? 0}
            </div>
          </div>
          <div className="surface-inset px-4 py-3">
            <div className="text-[12.5px] text-[#94A3B8]">Latest Activity</div>
            <div className="text-[13.5px] font-medium text-[#E2E8F0] truncate mt-1.5" title={latestExecution?.resultSummary}>
              {latestExecution?.startedAt
                ? new Date(latestExecution.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'No runs yet'}
            </div>
          </div>
        </div>
      </section>

      {/* Disabled Notice Banner */}
      {!enabled && (
        <div
          role="status"
          data-testid="hawkeye-disabled-banner"
          className="bg-amber-950/30 border border-amber-400/30 rounded-xl px-5 py-3.5 text-[13.5px] text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>
              <strong className="font-semibold">HAWKEYE is disabled.</strong> Automated Root Cause Analysis, Debugging, and Auto-Repair are paused across the platform. Historical results remain visible below.
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleHawkeye}
            disabled={toggling || userRole === 'viewer'}
            className="btn-primary-tactile h-9 px-4 text-[13px] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            Enable HAWKEYE
          </button>
        </div>
      )}

      {/* Workspace Tabs & Context Selectors */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="HAWKEYE workspace sections"
            className="control-segment inline-flex p-1 rounded-xl gap-1 overflow-x-auto max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pipeline'}
              onClick={() => setActiveTab('pipeline')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-medium rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === 'pipeline'
                  ? 'bg-[#17243A] text-[#F1F5FA] shadow-sm'
                  : 'text-[#94A3B8] hover:text-[#F1F5FA]'
              }`}
            >
              <Sparkles className="w-4 h-4 text-[#16B9F4] shrink-0" />
              Investigation &amp; Recovery
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'authorized-websites'}
              onClick={() => setActiveTab('authorized-websites')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-medium rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === 'authorized-websites'
                  ? 'bg-[#17243A] text-[#F1F5FA] shadow-sm'
                  : 'text-[#94A3B8] hover:text-[#F1F5FA]'
              }`}
            >
              <Globe className="w-4 h-4 text-[#16B9F4] shrink-0" />
              Authorized Websites
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'configuration'}
              onClick={() => setActiveTab('configuration')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-medium rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === 'configuration'
                  ? 'bg-[#17243A] text-[#F1F5FA] shadow-sm'
                  : 'text-[#94A3B8] hover:text-[#F1F5FA]'
              }`}
            >
              <Sliders className="w-4 h-4 text-[#16B9F4] shrink-0" />
              Configuration
            </button>
          </div>

          {activeTab === 'pipeline' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={currentIncident?.id ?? ''}
                onChange={(e) => setSelectedIncidentId(e.target.value)}
                aria-label="Select incident for HAWKEYE"
                className="h-10 px-3.5 text-[13px] bg-[#121D30] border border-slate-700/70 rounded-xl text-[#F1F5FA] w-60 focus:outline-none focus:border-[#16B9F4]"
              >
                {incidents.length === 0 && <option value="">No incidents in {operatingMode}</option>}
                {incidents.map((inc) => (
                  <option key={inc.id} value={inc.id}>
                    {inc.id} — {inc.errorType}
                  </option>
                ))}
              </select>

              <select
                value={activeRepairMode}
                onChange={(e) => handleRepairModeChange(e.target.value as RepairMode)}
                aria-label="Select repair execution mode"
                className="h-10 px-3.5 text-[13px] bg-[#121D30] border border-slate-700/70 rounded-xl text-[#16B9F4] focus:outline-none focus:border-[#16B9F4]"
              >
                <option value="SUGGEST_ONLY">Mode: Suggest Only</option>
                <option value="SANDBOX_AUTO_REPAIR">Mode: Sandbox Auto Repair</option>
                <option value="STAGING_REPAIR">Mode: Staging Repair</option>
                <option value="PRODUCTION_DEPLOYMENT">Mode: Production (Admin)</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Inline Execution / Action Feedback */}
      {busyAction && (
        <div
          role="status"
          className="bg-[#16B9F4]/10 border border-[#16B9F4]/30 rounded-xl px-5 py-3.5 text-[13.5px] text-sky-100 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5">
            <Loader2 className="w-4 h-4 text-[#16B9F4] animate-spin shrink-0" />
            <span>
              {busyAction === 'hawkeye-pipeline'
                ? 'HAWKEYE is executing Root Cause Analysis, AI Debugging, and Sandbox Verification...'
                : busyAction === 'hawkeye-url'
                  ? 'HAWKEYE is inspecting the website URL with live DNS, TLS, and HTTP checks...'
                  : busyAction === 'analyze'
                    ? 'Running Stage 1 Root Cause Analysis...'
                    : busyAction === 'generate'
                      ? 'Generating minimal fix candidate and isolated workspace backup...'
                      : `Executing authorized ${busyAction} operation...`}
            </span>
          </div>
          <span className="font-mono text-[12px] text-[#16B9F4] shrink-0">RUNNING</span>
        </div>
      )}

      {actionBanner && !busyAction && (
        <div
          role={actionBanner.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-5 py-3.5 text-[13.5px] flex items-center justify-between gap-3 border ${
            actionBanner.type === 'error'
              ? 'bg-red-950/35 border-red-500/35 text-red-200'
              : actionBanner.type === 'success'
                ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200'
                : 'bg-[#16B9F4]/10 border-[#16B9F4]/30 text-sky-100'
          }`}
        >
          <span>{actionBanner.message}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-[13px] underline opacity-80 hover:opacity-100 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 2: AUTHORIZED WEBSITES */}
      {activeTab === 'authorized-websites' && <AuthorizedWebsitesPanel />}

      {/* TAB 3: HAWKEYE CONFIGURATION */}
      {activeTab === 'configuration' && (
        <form
          onSubmit={handleSaveConfig}
          data-testid="hawkeye-config-form"
          className="surface-card p-6 sm:p-7 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
            <div>
              <h2 className="text-[18px] font-semibold text-[#F1F5FA] flex items-center gap-2">
                <Settings2 className="w-4.5 h-4.5 text-[#16B9F4]" />
                HAWKEYE Operational Configuration
              </h2>
              <p className="text-[13.5px] text-[#94A3B8] mt-1">
                Persisted policies governing autonomous investigation, authorized website recovery, and safety timeouts.
              </p>
            </div>
            {hawkeyeStatus?.config.updatedAt && (
              <span className="font-mono text-[12px] text-[#64748B]">
                Updated {new Date(hawkeyeStatus.config.updatedAt).toLocaleString()}
              </span>
            )}
          </div>

          {!configDraft ? (
            <div className="text-[14px] text-[#94A3B8]">Loading HAWKEYE configuration...</div>
          ) : (
            <>
              {/* Tactile Toggle Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  {
                    key: 'enabled' as const,
                    title: 'Enable HAWKEYE Agent',
                    desc: 'Master switch controlling automated Root Cause Analysis, Debugging, and Auto-Repair.',
                  },
                  {
                    key: 'autoInvestigateIncidents' as const,
                    title: 'Auto-Investigate New Incidents',
                    desc: 'Automatically start RCA and debugging when new error incidents arrive.',
                  },
                  {
                    key: 'autoRepairAuthorizedWebsites' as const,
                    title: 'Auto-Repair Authorized Websites',
                    desc: 'Permit autonomous crash recovery only on ownership-verified domains.',
                  },
                  {
                    key: 'autoRollbackOnFailure' as const,
                    title: 'Auto-Rollback on Verification Failure',
                    desc: 'Restore previous state automatically if post-repair health checks fail.',
                  },
                  {
                    key: 'activityLoggingEnabled' as const,
                    title: 'Persistent Execution Logging',
                    desc: 'Record every stage transition, authorization decision, and recovery outcome.',
                  },
                ].map((item) => {
                  const checked = configDraft[item.key];
                  return (
                    <div
                      key={item.key}
                      className={`surface-inset p-4 flex items-start justify-between gap-4 ${
                        item.key === 'activityLoggingEnabled' ? 'md:col-span-2' : ''
                      }`}
                    >
                      <div>
                        <div className="text-[14px] font-medium text-[#F1F5FA]">{item.title}</div>
                        <p className="text-[13px] text-[#94A3B8] mt-0.5 leading-relaxed">{item.desc}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        aria-label={item.title}
                        onClick={() => setConfigDraft({ ...configDraft, [item.key]: !checked })}
                        className={`tactile-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 mt-0.5 ${
                          checked ? 'bg-[#16B9F4]' : 'bg-slate-700'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`tactile-switch-thumb pointer-events-none inline-block h-5 w-5 rounded-full bg-white ${
                            checked ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Allowed Repair Operations */}
              <div className="space-y-3">
                <div>
                  <div className="text-[14.5px] font-semibold text-[#F1F5FA]">Allowed Repair Operations</div>
                  <p className="text-[13px] text-[#94A3B8] mt-0.5">
                    Intersected with each authorized website&apos;s per-site allowlist. Malware and spam findings remain detection-only.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {ALL_RECOVERY_OPERATIONS.map((op) => {
                    const checked = configDraft.allowedRepairOperations.includes(op.id);
                    return (
                      <label
                        key={op.id}
                        className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-[13.5px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#16B9F4]/12 border-[#16B9F4]/40 text-[#F1F5FA]'
                            : 'bg-[#0B1220] border-slate-800/80 text-[#94A3B8] hover:text-[#E2E8F0]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAllowedOp(op.id)}
                          className="h-4 w-4 rounded border-slate-600 bg-[#0B1220] accent-[#16B9F4]"
                        />
                        <span>{op.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Limits & Integrations */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="hawkeye-max-attempts" className="block text-[13.5px] font-medium text-[#CBD5E1] mb-1.5">
                    Maximum Repair Attempts (1–5)
                  </label>
                  <input
                    id="hawkeye-max-attempts"
                    type="number"
                    min={1}
                    max={5}
                    value={configDraft.maxRepairAttempts}
                    onChange={(e) =>
                      setConfigDraft({
                        ...configDraft,
                        maxRepairAttempts: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
                      })
                    }
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#F1F5FA] font-mono focus:outline-none focus:border-[#16B9F4]"
                  />
                </div>

                <div>
                  <label htmlFor="hawkeye-timeout-sec" className="block text-[13.5px] font-medium text-[#CBD5E1] mb-1.5">
                    Repair Timeout Duration (10–300 seconds)
                  </label>
                  <input
                    id="hawkeye-timeout-sec"
                    type="number"
                    min={10}
                    max={300}
                    value={configDraft.repairTimeoutSec}
                    onChange={(e) =>
                      setConfigDraft({
                        ...configDraft,
                        repairTimeoutSec: Math.max(10, Math.min(300, Number(e.target.value) || 45)),
                      })
                    }
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#F1F5FA] font-mono focus:outline-none focus:border-[#16B9F4]"
                  />
                </div>

                <div>
                  <label htmlFor="hawkeye-monitoring-integration" className="block text-[13.5px] font-medium text-[#CBD5E1] mb-1.5">
                    Monitoring Integration
                  </label>
                  <input
                    id="hawkeye-monitoring-integration"
                    type="text"
                    value={configDraft.monitoringIntegration}
                    onChange={(e) => setConfigDraft({ ...configDraft, monitoringIntegration: e.target.value })}
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#F1F5FA] focus:outline-none focus:border-[#16B9F4]"
                  />
                </div>

                <div>
                  <label htmlFor="hawkeye-deployment-integration" className="block text-[13.5px] font-medium text-[#CBD5E1] mb-1.5">
                    Deployment / Infrastructure Integration
                  </label>
                  <input
                    id="hawkeye-deployment-integration"
                    type="text"
                    value={configDraft.deploymentIntegration}
                    onChange={(e) => setConfigDraft({ ...configDraft, deploymentIntegration: e.target.value })}
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#F1F5FA] focus:outline-none focus:border-[#16B9F4]"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[13.5px] text-[#94A3B8]">
                  Operator role: <strong className="font-mono text-[#16B9F4] uppercase">{userRole}</strong>
                </span>
                <button
                  type="submit"
                  data-testid="hawkeye-save-config"
                  disabled={savingConfig || userRole === 'viewer'}
                  className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-5 text-[13.5px] rounded-xl disabled:opacity-45 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {savingConfig ? 'Saving...' : 'Save Configuration'}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* TAB 1: INVESTIGATION & RECOVERY */}
      {activeTab === 'pipeline' && (
        <div className="space-y-6">
          {/* Website URL Investigation Strip */}
          <form
            onSubmit={handleRunHawkeyeWebsite}
            className="surface-card p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="flex items-center gap-2 text-[13.5px] font-medium text-[#CBD5E1] shrink-0 px-1">
              <Globe className="w-4 h-4 text-[#16B9F4]" />
              <span>Website URL Investigation</span>
            </div>
            <input
              type="url"
              value={websiteUrlInput}
              onChange={(e) => setWebsiteUrlInput(e.target.value)}
              placeholder="https://example.com — live DNS, TLS, HTTP & authorized recovery check"
              aria-label="Website URL for HAWKEYE investigation"
              className="flex-1 h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#F1F5FA] placeholder:text-[#64748B] focus:outline-none focus:border-[#16B9F4]"
            />
            <button
              type="submit"
              disabled={!enabled || busyAction !== null || userRole === 'viewer'}
              className="btn-secondary-tactile h-10 inline-flex items-center justify-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
            >
              <Crosshair className="w-4 h-4 text-[#16B9F4]" />
              {busyAction === 'hawkeye-url' ? 'Investigating...' : 'Investigate URL'}
            </button>
          </form>

          {/* 6-Step Investigation Workflow Tracker */}
          <section className="surface-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-semibold text-[#F1F5FA]">Investigation Workflow</h2>
                <p className="text-[13px] text-[#94A3B8] mt-0.5">
                  Six-stage autonomous debugging and safety-gated recovery progress.
                </p>
              </div>
              {latestExecution && (
                <span className="font-mono text-[12.5px] text-[#94A3B8]">
                  {latestExecution.executionId} · <span className="text-[#16B9F4]">{latestExecution.overallStatus}</span>
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              {workflowSteps.map((step) => (
                <div key={step.number} className="surface-inset p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] text-[#64748B]">0{step.number}</span>
                    <WorkflowStateIcon state={step.state} />
                  </div>
                  <div className="text-[13.5px] font-semibold text-[#F1F5FA] leading-snug">{step.title}</div>
                  <div className={`text-[12px] font-medium ${workflowStateTone(step.state)}`}>{step.state}</div>
                  <p className="text-[12px] text-[#94A3B8] line-clamp-2 leading-relaxed" title={step.detail}>
                    {step.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {!currentIncident ? (
            <div className="surface-card p-10 text-center text-[14px] text-[#94A3B8]">
              No incidents available in {operatingMode} mode. Ingest logs on Error Logs or investigate a website URL above.
            </div>
          ) : (
            <>
              {/* Current Incident Summary & Permitted Recovery Controls */}
              <section className="surface-card p-6 space-y-5">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5 text-[13px] text-[#94A3B8]">
                      <span className="font-mono font-semibold text-[#16B9F4]">{currentIncident.id}</span>
                      <span className="text-[#475569]">·</span>
                      <SeverityLabel severity={currentIncident.severity} />
                      <span className="text-[#475569]">·</span>
                      <span className="text-[#CBD5E1]">{currentIncident.service}</span>
                      <span className="text-[#475569]">·</span>
                      <IncidentStatusLabel status={currentRepair?.status ?? currentIncident.status} />
                    </div>
                    <h2 className="text-[19px] font-semibold text-[#F1F5FA] leading-snug">{currentIncident.title}</h2>
                    <p className="text-[13.5px] font-mono text-red-300 break-words leading-relaxed">
                      {currentIncident.errorMessage}
                    </p>
                  </div>

                  {currentIncident.rca && (
                    <div className="surface-inset px-4 py-3 shrink-0 md:text-right">
                      <div className="text-[12px] text-[#94A3B8]">RCA Confidence</div>
                      <div className="text-[24px] font-bold font-mono text-[#16B9F4] tabular-nums leading-tight mt-0.5">
                        {currentIncident.rca.confidenceScore}%
                      </div>
                    </div>
                  )}
                </div>

                {/* Primary & Gated Recovery Controls */}
                <div className="pt-4 border-t border-slate-800/80 space-y-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      data-testid="hawkeye-run-e2e"
                      onClick={handleRunHawkeyeIncident}
                      disabled={!enabled || busyAction !== null || userRole === 'viewer'}
                      className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-4.5 text-[13.5px] rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      {busyAction === 'hawkeye-pipeline' ? 'Running HAWKEYE...' : 'Run HAWKEYE End-to-End'}
                    </button>

                    <button
                      type="button"
                      onClick={handleAnalyzeRootCause}
                      disabled={!enabled || busyAction !== null || userRole === 'viewer'}
                      className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-3.5 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-[#16B9F4]" />
                      Analyze RCA
                    </button>

                    <button
                      type="button"
                      onClick={handleGenerateFix}
                      disabled={!enabled || busyAction !== null || userRole === 'viewer'}
                      className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-3.5 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
                    >
                      <Code2 className="w-4 h-4 text-[#8B7CFF]" />
                      Debug &amp; Generate Fix
                    </button>

                    <button
                      type="button"
                      onClick={handleRunTests}
                      disabled={!currentRepair || busyAction !== null}
                      className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-3.5 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-40 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      Run Sandbox Tests
                    </button>

                    <button
                      type="button"
                      onClick={() => setPreviewOpen(true)}
                      disabled={!currentRepair}
                      className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-3.5 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-40 cursor-pointer"
                    >
                      <Code2 className="w-4 h-4 text-[#94A3B8]" />
                      Preview Diff
                    </button>

                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      disabled={!currentRepair}
                      className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-3.5 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-40 cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-[#94A3B8]" />
                      Repair Report
                    </button>
                  </div>

                  {/* Approval, Deployment & Rollback Controls */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => currentRepair && setConfirmAction({ type: 'approve', repairId: currentRepair.id })}
                      disabled={
                        !currentRepair ||
                        currentRepair.testResult?.overallStatus !== 'PASSED' ||
                        Boolean(currentRepair.approvedAt) ||
                        busyAction !== null
                      }
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 rounded-xl transition-colors whitespace-nowrap disabled:opacity-35 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Approve Repair
                    </button>

                    <button
                      type="button"
                      onClick={() => currentRepair && setConfirmAction({ type: 'staging', repairId: currentRepair.id })}
                      disabled={!currentRepair || !currentRepair.approvedAt || activeRepairMode === 'SUGGEST_ONLY' || busyAction !== null}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium bg-[#16B9F4]/15 hover:bg-[#16B9F4]/25 text-sky-200 border border-[#16B9F4]/35 rounded-xl transition-colors whitespace-nowrap disabled:opacity-35 cursor-pointer"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      Apply to Staging
                    </button>

                    <button
                      type="button"
                      onClick={() => currentRepair && setConfirmAction({ type: 'production', repairId: currentRepair.id })}
                      disabled={!currentRepair || !currentRepair.approvedAt || activeRepairMode === 'SUGGEST_ONLY' || busyAction !== null}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/35 rounded-xl transition-colors whitespace-nowrap disabled:opacity-35 cursor-pointer"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      Deploy Production
                    </button>

                    <button
                      type="button"
                      onClick={handleCreateBranch}
                      disabled={!currentRepair || busyAction !== null}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium bg-[#0B1220] hover:bg-[#17243A] text-[#CBD5E1] border border-slate-700/70 rounded-xl transition-colors whitespace-nowrap disabled:opacity-35 cursor-pointer"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      Create Branch
                    </button>

                    <button
                      type="button"
                      onClick={() => currentRepair && setConfirmAction({ type: 'rollback', repairId: currentRepair.id })}
                      disabled={!currentRepair || busyAction !== null}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/35 rounded-xl transition-colors whitespace-nowrap disabled:opacity-35 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Roll Back
                    </button>
                  </div>
                </div>
              </section>

              {/* Collapsible Section 1: Root Cause Evidence & Hypotheses */}
              <section className="surface-card overflow-hidden">
                <button
                  type="button"
                  aria-expanded={rcaOpen}
                  onClick={() => setRcaOpen((v) => !v)}
                  className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#17243A]/45 transition-colors cursor-pointer"
                >
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#F1F5FA]">Root Cause Analysis &amp; Evidence</h3>
                    <p className="text-[13px] text-[#94A3B8] mt-0.5">
                      {currentIncident.rca
                        ? `${currentIncident.rca.confidenceScore}% confidence · ${currentIncident.rca.modelUsed}`
                        : 'Not analyzed yet'}
                    </p>
                  </div>
                  {rcaOpen ? (
                    <ChevronUp className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  )}
                </button>

                {rcaOpen && (
                  <div className="px-6 pb-6 pt-2 border-t border-slate-800/70">
                    {!currentIncident.rca ? (
                      <p className="text-[14px] text-[#94A3B8]">
                        Run Root Cause Analysis or HAWKEYE End-to-End to inspect log evidence and affected components.
                      </p>
                    ) : (
                      <div className="space-y-5 pt-2">
                        <div className="space-y-2.5">
                          <p className="text-[15px] text-[#F1F5FA] leading-relaxed font-medium">
                            {currentIncident.rca.primaryRootCause}
                          </p>
                          <p className="text-[13.5px] text-[#94A3B8] leading-relaxed">
                            <strong className="text-[#CBD5E1]">Summary:</strong> {currentIncident.rca.errorSummary}
                          </p>
                          {currentIncident.rca.suggestedSolution && (
                            <p className="text-[13.5px] text-[#CBD5E1] leading-relaxed">
                              <strong className="text-emerald-400">Suggested solution:</strong> {currentIncident.rca.suggestedSolution}
                            </p>
                          )}
                          {currentIncident.rca.affectedFiles && currentIncident.rca.affectedFiles.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <span className="text-[13px] font-medium text-[#94A3B8]">Affected files:</span>
                              {currentIncident.rca.affectedFiles.map((file) => (
                                <code
                                  key={file}
                                  className="px-2.5 py-1 bg-[#0B1220] border border-slate-700/70 rounded-lg font-mono text-[12px] text-[#16B9F4]"
                                >
                                  {file}
                                </code>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="surface-inset p-4 space-y-2.5">
                            <div className="flex items-center gap-2 text-emerald-400 text-[13.5px] font-semibold">
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Confirmed Log Evidence</span>
                            </div>
                            <ul className="space-y-1.5 text-[13.5px] text-[#CBD5E1] list-disc pl-5 leading-relaxed">
                              {currentIncident.rca.confirmedEvidence.map((item, idx) => (
                                <li key={idx}>{item}</li>
                              ))}
                            </ul>
                          </div>

                          <div className="surface-inset p-4 space-y-2.5">
                            <div className="flex items-center gap-2 text-amber-300 text-[13.5px] font-semibold">
                              <HelpCircle className="w-4 h-4" />
                              <span>Hypotheses &amp; Alternatives</span>
                            </div>
                            <ul className="space-y-1.5 text-[13.5px] text-[#CBD5E1] list-disc pl-5 leading-relaxed">
                              {currentIncident.rca.hypotheses.map((item, idx) => (
                                <li key={`h-${idx}`}>{item}</li>
                              ))}
                              {currentIncident.rca.alternativeHypotheses.map((item, idx) => (
                                <li key={`a-${idx}`} className="text-[#94A3B8]">{item}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Collapsible Section 2: Learning Agent Historical Comparison */}
              <section className="surface-card overflow-hidden">
                <button
                  type="button"
                  aria-expanded={learningOpen}
                  onClick={() => setLearningOpen((v) => !v)}
                  className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#17243A]/45 transition-colors cursor-pointer"
                >
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#F1F5FA]">Historical Operational Memory &amp; Adaptive Guidance</h3>
                    <p className="text-[13px] text-[#94A3B8] mt-0.5">
                      Compare this incident against verified SQLite incident history before authorizing recovery.
                    </p>
                  </div>
                  {learningOpen ? (
                    <ChevronUp className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  )}
                </button>
                {learningOpen && (
                  <div className="px-6 pb-6 pt-3 border-t border-slate-800/70">
                    <HistoricalIncidentComparison incidentId={currentIncident.id} compact />
                  </div>
                )}
              </section>

              {/* Collapsible Section 3: AI Debugging & Code Diff */}
              <section className="surface-card overflow-hidden">
                <button
                  type="button"
                  aria-expanded={debugOpen}
                  onClick={() => setDebugOpen((v) => !v)}
                  className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#17243A]/45 transition-colors cursor-pointer"
                >
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#F1F5FA]">AI Debugging, Patch Diff &amp; Commands</h3>
                    <p className="text-[13px] text-[#94A3B8] mt-0.5">
                      {currentIncident.debugging
                        ? currentIncident.debugging.problematicCodeLocation
                        : 'Generate a fix to inspect code diffs and verification commands'}
                    </p>
                  </div>
                  {debugOpen ? (
                    <ChevronUp className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  )}
                </button>

                {debugOpen && (
                  <div className="px-6 pb-6 pt-4 border-t border-slate-800/70 space-y-5">
                    {!currentIncident.debugging ? (
                      <p className="text-[14px] text-[#94A3B8]">
                        Stage 2 AI Debugging has not generated a patch for {currentIncident.id} yet.
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[13.5px]">
                          <div className="surface-inset p-4">
                            <div className="text-[12.5px] font-semibold text-[#94A3B8]">Why the Error Occurs</div>
                            <p className="text-[#E2E8F0] mt-1.5 leading-relaxed">{currentIncident.debugging.whyErrorOccurs}</p>
                          </div>
                          <div className="surface-inset p-4">
                            <div className="text-[12.5px] font-semibold text-[#94A3B8]">Expected Result</div>
                            <p className="text-emerald-300 mt-1.5 leading-relaxed">{currentIncident.debugging.expectedResult}</p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                          <div className="surface-inset overflow-hidden">
                            <div className="px-4 py-2.5 border-b border-slate-800/80 text-[12.5px] font-semibold text-red-300">
                              Original Code
                            </div>
                            <pre className="p-4 text-[12.5px] font-mono text-[#CBD5E1] overflow-x-auto leading-relaxed">
                              {currentIncident.debugging.beforeSnippet}
                            </pre>
                          </div>
                          <div className="surface-inset overflow-hidden">
                            <div className="px-4 py-2.5 border-b border-slate-800/80 text-[12.5px] font-semibold text-emerald-400">
                              Suggested Corrected Code
                            </div>
                            <pre className="p-4 text-[12.5px] font-mono text-emerald-200 overflow-x-auto leading-relaxed">
                              {currentIncident.debugging.suggestedCode}
                            </pre>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          <div className="surface-inset p-4 space-y-2.5">
                            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F1F5FA]">
                              <Terminal className="w-4 h-4 text-[#16B9F4]" />
                              <span>Debugging Commands</span>
                            </div>
                            <div className="space-y-2">
                              {currentIncident.debugging.debuggingCommands.map((cmd, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between gap-2 bg-[#080D18] border border-slate-800 rounded-lg px-3.5 py-2 font-mono text-[12.5px] text-[#E2E8F0]"
                                >
                                  <code className="truncate">{cmd}</code>
                                  <button
                                    type="button"
                                    onClick={() => copyCommand(cmd, idx)}
                                    aria-label={`Copy debugging command ${idx + 1}`}
                                    className="text-[#94A3B8] hover:text-[#16B9F4] shrink-0 cursor-pointer"
                                  >
                                    {copiedIdx === idx ? (
                                      <Check className="w-4 h-4 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-4 h-4" />
                                    )}
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="surface-inset p-4 space-y-3">
                            <div className="text-[13.5px] font-semibold text-[#F1F5FA]">Verification Checklist</div>
                            <ul className="space-y-1.5 text-[13px] text-[#CBD5E1] list-disc pl-5 leading-relaxed">
                              {currentIncident.debugging.verificationChecklist.map((item, idx) => (
                                <li key={idx}>{item}</li>
                              ))}
                            </ul>
                            {currentIncident.debugging.possibleSideEffects.length > 0 && (
                              <div className="pt-2.5 border-t border-slate-800/80">
                                <div className="text-[12.5px] font-semibold text-amber-300 mb-1">Possible Side Effects</div>
                                <ul className="space-y-1 text-[13px] text-[#94A3B8] list-disc pl-5">
                                  {currentIncident.debugging.possibleSideEffects.map((s, i) => (
                                    <li key={i}>{s}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>

              {/* Collapsible Section 4: Sandbox Verification & 13-Step Safety Workflow */}
              <section className="surface-card overflow-hidden">
                <button
                  type="button"
                  aria-expanded={sandboxOpen}
                  onClick={() => setSandboxOpen((v) => !v)}
                  className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#17243A]/45 transition-colors cursor-pointer"
                >
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#F1F5FA]">Sandbox Verification &amp; 13-Step Safety Audit</h3>
                    <p className="text-[13px] text-[#94A3B8] mt-0.5">
                      {currentRepair
                        ? `${currentRepair.id} · Test status: ${currentRepair.testResult?.overallStatus ?? 'Not run'}`
                        : 'Initialize a repair candidate to inspect isolated sandbox checks'}
                    </p>
                  </div>
                  {sandboxOpen ? (
                    <ChevronUp className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-[#94A3B8] shrink-0" />
                  )}
                </button>

                {sandboxOpen && (
                  <div className="px-6 pb-6 pt-4 border-t border-slate-800/70 space-y-5">
                    {!currentRepair ? (
                      <p className="text-[14px] text-[#94A3B8]">
                        Run &quot;Debug &amp; Generate Fix&quot; or &quot;Run HAWKEYE End-to-End&quot; to create a sandboxed repair candidate.
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                          <div className="surface-inset p-4">
                            <div className="text-[12px] text-[#94A3B8]">Repair Eligibility</div>
                            <div className={`mt-1 text-[14px] font-semibold font-mono ${currentRepair.eligible ? 'text-emerald-400' : 'text-red-400'}`}>
                              {currentRepair.eligible ? 'ELIGIBLE' : 'BLOCKED'}
                            </div>
                            <p className="text-[12.5px] text-[#94A3B8] mt-1">{currentRepair.eligibilityReason}</p>
                          </div>
                          <div className="surface-inset p-4">
                            <div className="text-[12px] text-[#94A3B8]">Backup Snapshot</div>
                            <div className="mt-1 text-[14px] font-semibold font-mono text-[#16B9F4]">{currentRepair.backupStatus}</div>
                            <p className="text-[12px] text-[#94A3B8] mt-1 font-mono truncate">{currentRepair.backupId ?? 'None'}</p>
                          </div>
                          <div className="surface-inset p-4">
                            <div className="text-[12px] text-[#94A3B8]">Branch</div>
                            <div className="mt-1 text-[14px] font-semibold font-mono text-[#F1F5FA] truncate">
                              {currentRepair.branchName ?? 'Isolated Sandbox'}
                            </div>
                            <p className="text-[12.5px] text-[#94A3B8] mt-1">
                              {currentRepair.repositoryConnected ? (
                                'GitHub Connected'
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setActiveNav('integrations')}
                                  className="text-[#16B9F4] hover:underline cursor-pointer"
                                >
                                  Connect GitHub
                                </button>
                              )}
                            </p>
                          </div>
                          <div className="surface-inset p-4">
                            <div className="text-[12px] text-[#94A3B8]">Sandbox Test Result</div>
                            <div
                              className={`mt-1 text-[14px] font-semibold font-mono ${
                                currentRepair.testResult?.overallStatus === 'PASSED'
                                  ? 'text-emerald-400'
                                  : currentRepair.testResult?.overallStatus === 'FAILED'
                                    ? 'text-red-400'
                                    : 'text-amber-300'
                              }`}
                            >
                              {currentRepair.testResult?.overallStatus ?? 'NOT RUN'}
                            </div>
                            <p className="text-[12.5px] text-[#94A3B8] mt-1">
                              {currentRepair.approvedBy ? `Approved by ${currentRepair.approvedBy}` : 'Approval pending'}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                          <div className="surface-inset p-4 space-y-3">
                            <h4 className="text-[14px] font-semibold text-[#F1F5FA]">Sandbox Checks</h4>
                            {!currentRepair.testResult ? (
                              <p className="text-[13.5px] text-[#94A3B8]">
                                Click &quot;Run Sandbox Tests&quot; above to run syntax, build, and safety verification checks.
                              </p>
                            ) : (
                              <div className="space-y-2.5">
                                {currentRepair.testResult.checks.map((chk, idx) => (
                                  <div key={idx} className="p-3 bg-[#080D18] border border-slate-800/80 rounded-lg flex items-start justify-between gap-3">
                                    <div className="space-y-0.5">
                                      <div className="text-[13.5px] font-medium text-[#F1F5FA] flex items-center gap-2">
                                        {chk.status === 'PASSED' ? (
                                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                                        ) : (
                                          <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                                        )}
                                        <span>{chk.name}</span>
                                      </div>
                                      <p className="text-[12.5px] text-[#94A3B8]">{chk.details}</p>
                                    </div>
                                    <span className="font-mono text-[12px] text-[#64748B] whitespace-nowrap">{chk.durationMs}ms</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="surface-inset p-4 space-y-2.5">
                            <h4 className="text-[14px] font-semibold text-[#F1F5FA]">13-Step Controlled Workflow</h4>
                            <ol className="space-y-2">
                              {currentRepair.workflowSteps.map((st) => (
                                <li
                                  key={st.step}
                                  className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-800/60 last:border-b-0 text-[13px]"
                                >
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    <span className="font-mono text-[#64748B] w-5 shrink-0 tabular-nums">
                                      {String(st.step).padStart(2, '0')}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="font-medium text-[#E2E8F0]">{st.title}</div>
                                      <div className="text-[#94A3B8] text-[12px]">{st.details}</div>
                                    </div>
                                  </div>
                                  <span
                                    className={`font-mono text-[11.5px] font-medium whitespace-nowrap shrink-0 ${
                                      st.status === 'COMPLETED'
                                        ? 'text-emerald-400'
                                        : st.status === 'IN_PROGRESS'
                                          ? 'text-[#16B9F4]'
                                          : st.status === 'FAILED' || st.status === 'BLOCKED'
                                            ? 'text-red-400'
                                            : 'text-[#64748B]'
                                    }`}
                                  >
                                    {st.status}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>
            </>
          )}

          {/* Collapsible HAWKEYE Execution History */}
          {hawkeyeStatus && hawkeyeStatus.history.length > 0 && (
            <section className="surface-card overflow-hidden">
              <button
                type="button"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((v) => !v)}
                className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#17243A]/45 transition-colors cursor-pointer"
              >
                <div>
                  <h3 className="text-[16px] font-semibold text-[#F1F5FA]">Execution History</h3>
                  <p className="text-[13px] text-[#94A3B8] mt-0.5">
                    {hawkeyeStatus.history.length} recorded HAWKEYE pipeline run{hawkeyeStatus.history.length === 1 ? '' : 's'}
                  </p>
                </div>
                {historyOpen ? (
                  <ChevronUp className="w-5 h-5 text-[#94A3B8] shrink-0" />
                ) : (
                  <ChevronDown className="w-5 h-5 text-[#94A3B8] shrink-0" />
                )}
              </button>

              {historyOpen && (
                <div className="overflow-x-auto border-t border-slate-800/80">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="bg-[#0B1220]/70 border-b border-slate-800/80 text-[#94A3B8]">
                        <th className="py-3 px-4 font-medium">Execution ID</th>
                        <th className="py-3 px-4 font-medium">Target</th>
                        <th className="py-3 px-4 font-medium">Trigger</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                        <th className="py-3 px-4 font-medium">Summary</th>
                        <th className="py-3 px-4 font-medium">Started</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {hawkeyeStatus.history.slice(0, 12).map((run) => (
                        <tr key={run.executionId} className="hover:bg-[#17243A]/50">
                          <td className="py-3 px-4 font-mono text-[#16B9F4] whitespace-nowrap">{run.executionId}</td>
                          <td className="py-3 px-4 font-mono text-[#E2E8F0] max-w-xs truncate">
                            {run.websiteUrl || run.incidentId || '—'}
                          </td>
                          <td className="py-3 px-4 font-mono text-[#94A3B8] whitespace-nowrap">{run.triggerSource}</td>
                          <td className="py-3 px-4 font-mono font-medium whitespace-nowrap">
                            <span
                              className={
                                run.overallStatus === 'COMPLETED'
                                  ? 'text-emerald-400'
                                  : run.overallStatus === 'FAILED'
                                    ? 'text-red-400'
                                    : 'text-amber-300'
                              }
                            >
                              {run.overallStatus}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-[#CBD5E1] max-w-md truncate" title={run.resultSummary}>
                            {run.resultSummary}
                          </td>
                          <td className="py-3 px-4 font-mono text-[#94A3B8] whitespace-nowrap tabular-nums">
                            {new Date(run.startedAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Preview Code Changes Modal */}
      {previewOpen && currentRepair && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Code Changes Preview"
          onClick={() => setPreviewOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated animate-modal-enter w-full max-w-5xl p-6 sm:p-7 space-y-5 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[18px] font-semibold text-[#F1F5FA]">
                  Code Changes Preview — {currentRepair.filesAffected.join(', ')}
                </h2>
                <p className="text-[13.5px] text-[#94A3B8] mt-1">
                  Isolated workspace preview. Source files are never modified without explicit approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                aria-label="Close code diff preview"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="surface-inset overflow-hidden">
                <div className="px-4 py-2.5 text-[12.5px] font-semibold text-red-300 border-b border-slate-800/80">
                  Original Snapshot ({currentRepair.backupId})
                </div>
                <pre className="p-4 text-[12.5px] font-mono text-[#CBD5E1] overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {currentRepair.originalCodeSnapshot}
                </pre>
              </div>
              <div className="surface-inset overflow-hidden">
                <div className="px-4 py-2.5 text-[12.5px] font-semibold text-emerald-400 border-b border-slate-800/80">
                  Proposed Modified Code
                </div>
                <pre className="p-4 text-[12.5px] font-mono text-emerald-200 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {currentRepair.proposedCode}
                </pre>
              </div>
            </div>
            <div>
              <div className="text-[13px] font-semibold text-[#94A3B8] mb-2">Unified Patch Diff</div>
              <pre className="surface-inset p-4 text-[12.5px] font-mono text-[#E2E8F0] overflow-x-auto whitespace-pre-wrap leading-relaxed">
                {currentRepair.diffPreview}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Repair Report Modal */}
      {reportOpen && currentRepair && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Repair Report"
          onClick={() => setReportOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated animate-modal-enter w-full max-w-2xl p-6 sm:p-7 space-y-5"
          >
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-[18px] font-semibold text-[#F1F5FA]">
                HAWKEYE Repair Report — {currentRepair.id}
              </h2>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                aria-label="Close repair report"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="surface-inset p-4 space-y-2 text-[13px] text-[#CBD5E1] font-mono">
              <div>Incident: {currentRepair.incidentId}</div>
              <div>Status: {currentRepair.status}</div>
              <div>Backup: {currentRepair.backupId} ({currentRepair.backupStatus})</div>
              <div>Branch: {currentRepair.branchName ?? 'Isolated Sandbox'}</div>
              <div>Approved By: {currentRepair.approvedBy ?? 'Not approved'}</div>
              <div>Applied Target: {currentRepair.appliedTarget ?? 'Not applied'}</div>
              {currentRepair.rolledBackAt && (
                <div>
                  Rolled Back: {new Date(currentRepair.rolledBackAt).toLocaleString()} ({currentRepair.rollbackReason})
                </div>
              )}
            </div>
            <p className="text-[14.5px] text-[#E2E8F0] leading-relaxed">
              {currentRepair.repairReport ?? 'Run sandbox tests to generate a full verification report.'}
            </p>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Sensitive Operations */}
      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.type === 'approve'
            ? 'Confirm Human Approval Gate'
            : confirmAction?.type === 'staging'
              ? 'Confirm Staging Repair Deployment'
              : confirmAction?.type === 'production'
                ? 'Confirm Production Deployment (Administrator Authorization)'
                : 'Confirm Controlled Rollback'
        }
        description={
          confirmAction?.type === 'approve'
            ? 'You are approving this sandbox-verified patch for authorized deployment. This approval will be permanently recorded in the audit log.'
            : confirmAction?.type === 'staging'
              ? `Apply approved patch ${currentRepair?.id ?? ''} to STAGING and execute post-repair verification checks?`
              : confirmAction?.type === 'production'
                ? 'Production deployment requires explicit Administrator authorization and a connected repository/deployment target in LIVE mode. Proceed?'
                : `Restore backup snapshot ${currentRepair?.backupId ?? ''} and mark this repair as ROLLED BACK? Historical incident evidence will be preserved.`
        }
        confirmLabel={
          confirmAction?.type === 'approve'
            ? 'Approve Repair'
            : confirmAction?.type === 'staging'
              ? 'Apply to Staging'
              : confirmAction?.type === 'production'
                ? 'Authorize Production Deploy'
                : 'Execute Rollback'
        }
        variant={confirmAction?.type === 'rollback' || confirmAction?.type === 'production' ? 'danger' : 'primary'}
        requireReason={confirmAction?.type === 'rollback'}
        reasonValue={rollbackReason}
        onReasonChange={setRollbackReason}
        busy={busyAction !== null}
        onConfirm={executeConfirmedAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
