import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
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
  HawkeyeStageState,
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

function formatStageLabel(status: HawkeyeStageState): string {
  switch (status) {
    case 'IN_PROGRESS':
      return 'In Progress';
    case 'EXECUTING':
      return 'Executing';
    case 'COMPLETED':
      return 'Completed';
    case 'SUCCESSFUL':
      return 'Successful';
    case 'FAILED':
      return 'Failed';
    case 'WAITING':
      return 'Waiting';
    case 'PENDING':
      return 'Pending';
    case 'SKIPPED':
      return 'Skipped';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return 'Idle';
  }
}

function stageTone(status: HawkeyeStageState): string {
  if (status === 'COMPLETED' || status === 'SUCCESSFUL') return 'text-emerald-400';
  if (status === 'IN_PROGRESS' || status === 'EXECUTING') return 'text-cyan-400';
  if (status === 'FAILED') return 'text-red-400';
  if (status === 'CANCELLED' || status === 'WAITING') return 'text-amber-400';
  return 'text-slate-400';
}

function StageStatusIcon({ status }: { status: HawkeyeStageState }) {
  if (status === 'COMPLETED' || status === 'SUCCESSFUL') {
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (status === 'IN_PROGRESS' || status === 'EXECUTING') {
    return <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />;
  }
  if (status === 'FAILED') {
    return <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />;
  }
  if (status === 'CANCELLED' || status === 'WAITING') {
    return <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  return <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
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

  const stageRows = latestExecution
    ? [
        { key: 'rootCauseAnalysis', label: '1. Root Cause Analysis', stage: latestExecution.stages.rootCauseAnalysis },
        { key: 'aiDebugging', label: '2. AI Debugging', stage: latestExecution.stages.aiDebugging },
        { key: 'repairPlanning', label: '3. Repair Planning', stage: latestExecution.stages.repairPlanning },
        { key: 'autoRepair', label: '4. Auto-Repair', stage: latestExecution.stages.autoRepair },
        { key: 'recoveryVerification', label: '5. Recovery Verification', stage: latestExecution.stages.recoveryVerification },
      ]
    : [];

  return (
    <div className="space-y-6 pb-16">
      {/* Unified HAWKEYE Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className={`w-8 h-8 rounded-md border flex items-center justify-center ${
              enabled ? 'bg-sky-500/15 border-sky-500/40 text-sky-400' : 'bg-amber-500/10 border-amber-500/35 text-amber-400'
            }`}>
              <Crosshair className="w-4 h-4" />
            </div>
            <h1 className="text-2xl font-bold text-slate-100 tracking-tight">HAWKEYE</h1>
            <span
              data-testid="hawkeye-workspace-status"
              className={`font-mono text-xs font-semibold px-2 py-0.5 rounded border ${
                runtimeStatus === 'RUNNING'
                  ? 'bg-cyan-950/50 border-cyan-500/40 text-cyan-300'
                  : runtimeStatus === 'DISABLED'
                    ? 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                    : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
              }`}
            >
              {runtimeStatus === 'RUNNING'
                ? 'RUNNING'
                : runtimeStatus === 'DISABLED'
                  ? 'DISABLED'
                  : runtimeStatus === 'CANCELLING'
                    ? 'CANCELLING'
                    : 'ENABLED · READY'}
            </span>
          </div>
          <p className="text-sm text-slate-400">
            Intelligent Root Cause Analysis, Debugging &amp; Autonomous Repair Agent — unified 3-stage pipeline with authorization gating and instant rollback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {hawkeyeStatus?.activeExecution && (
            <button
              type="button"
              onClick={handleCancelActive}
              disabled={cancelling || userRole === 'viewer'}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40 rounded-md"
            >
              <Square className="w-3.5 h-3.5" />
              {cancelling ? 'Cancelling...' : 'Cancel Active Run'}
            </button>
          )}

          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-md bg-[#0F172A] border border-slate-700">
            <span className="text-xs font-medium text-slate-300">
              {enabled ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Toggle HAWKEYE Agent in Workspace"
              data-testid="hawkeye-workspace-toggle"
              disabled={toggling || userRole === 'viewer'}
              onClick={handleToggleHawkeye}
              className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50 ${
                enabled ? 'bg-emerald-500' : 'bg-slate-700'
              }`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <select
            value={currentIncident?.id ?? ''}
            onChange={(e) => setSelectedIncidentId(e.target.value)}
            aria-label="Select incident for HAWKEYE"
            className="px-3 py-2 text-xs bg-[#0F172A] border border-slate-700 rounded-md text-slate-100 max-w-xs"
          >
            {incidents.length === 0 && <option value="">No incidents in {operatingMode}</option>}
            {incidents.map((inc) => (
              <option key={inc.id} value={inc.id}>
                {inc.id} — {inc.errorType} ({inc.service})
              </option>
            ))}
          </select>

          <select
            value={activeRepairMode}
            onChange={(e) => handleRepairModeChange(e.target.value as RepairMode)}
            aria-label="Select repair execution mode"
            className="px-3 py-2 text-xs bg-[#0F172A] border border-slate-700 rounded-md text-sky-300"
          >
            <option value="SUGGEST_ONLY">Mode: Suggest Only</option>
            <option value="SANDBOX_AUTO_REPAIR">Mode: Sandbox Auto Repair</option>
            <option value="STAGING_REPAIR">Mode: Staging Repair</option>
            <option value="PRODUCTION_DEPLOYMENT">Mode: Production Deployment (Admin)</option>
          </select>
        </div>
      </div>

      {/* Disabled Notice Banner */}
      {!enabled && (
        <div
          role="status"
          data-testid="hawkeye-disabled-banner"
          className="bg-amber-950/35 border border-amber-500/40 rounded-lg px-4 py-3 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>HAWKEYE is currently disabled.</strong> Automated Root Cause Analysis, AI Debugging, and Auto-Repair actions are paused across Sentinel AI, URL scans, and this workspace. Historical results remain visible below.
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleHawkeye}
            disabled={toggling || userRole === 'viewer'}
            className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md whitespace-nowrap shrink-0"
          >
            Enable HAWKEYE
          </button>
        </div>
      )}

      {/* Workspace Tabs */}
      <div role="tablist" aria-label="HAWKEYE workspace sections" className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 pb-3">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pipeline'}
          onClick={() => setActiveTab('pipeline')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors ${
            activeTab === 'pipeline'
              ? 'bg-sky-600/20 border-sky-500/45 text-sky-200'
              : 'bg-[#0F172A] border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Unified Pipeline &amp; Repair
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'authorized-websites'}
          onClick={() => setActiveTab('authorized-websites')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors ${
            activeTab === 'authorized-websites'
              ? 'bg-sky-600/20 border-sky-500/45 text-sky-200'
              : 'bg-[#0F172A] border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          Authorized Websites
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'configuration'}
          onClick={() => setActiveTab('configuration')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors ${
            activeTab === 'configuration'
              ? 'bg-sky-600/20 border-sky-500/45 text-sky-200'
              : 'bg-[#0F172A] border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          Configuration
        </button>
      </div>

      {/* Inline Execution / Action Feedback */}
      {busyAction && (
        <div role="status" className="bg-sky-950/50 border border-sky-500/40 rounded-lg px-4 py-3 text-xs text-sky-200 flex items-center justify-between gap-2">
          <span>
            {busyAction === 'hawkeye-pipeline'
              ? 'HAWKEYE executing sequential Stage 1 (Root Cause Analysis) -> Stage 2 (AI Debugging) -> Stage 3 (Sandbox Verification)...'
              : busyAction === 'hawkeye-url'
                ? 'HAWKEYE scanning website URL with real DNS, TLS, HTTP, and authorized crash recovery workflow...'
                : busyAction === 'analyze'
                  ? 'HAWKEYE Stage 1: Running Gemini Root Cause Analysis...'
                  : busyAction === 'generate'
                    ? 'HAWKEYE Stage 2: Synthesizing minimal code fix and isolated workspace backup...'
                    : `HAWKEYE Stage 3: Executing authorized ${busyAction} action...`}
          </span>
          <span className="font-mono text-sky-400 shrink-0">RUNNING</span>
        </div>
      )}

      {actionBanner && !busyAction && (
        <div
          role={actionBanner.type === 'error' ? 'alert' : 'status'}
          className={`rounded-lg px-4 py-3 text-xs flex items-center justify-between gap-3 border ${
            actionBanner.type === 'error'
              ? 'bg-red-950/40 border-red-500/40 text-red-200'
              : actionBanner.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                : 'bg-sky-950/40 border-sky-500/40 text-sky-200'
          }`}
        >
          <span>{actionBanner.message}</span>
          <button type="button" onClick={() => setActionBanner(null)} className="text-xs underline opacity-80 hover:opacity-100 shrink-0">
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
          className="bg-[#0F172A] border border-slate-800 rounded-lg p-6 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-sky-400" />
                HAWKEYE Operational Configuration
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Persisted backend settings governing autonomous investigation, authorized website recovery, safety timeouts, and integrations.
              </p>
            </div>
            {hawkeyeStatus?.config.updatedAt && (
              <span className="font-mono text-[11px] text-slate-500">
                Updated {new Date(hawkeyeStatus.config.updatedAt).toLocaleString()} by {hawkeyeStatus.config.updatedBy}
              </span>
            )}
          </div>

          {!configDraft ? (
            <div className="text-sm text-slate-400">Loading HAWKEYE configuration...</div>
          ) : (
            <>
              {/* Toggle Switches */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-start justify-between gap-3 p-4 rounded-lg bg-[#090F1D] border border-slate-800 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Enable / Disable HAWKEYE</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">Master switch controlling all automated RCA, AI Debugging, and Auto-Repair tasks.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={configDraft.enabled}
                    onChange={(e) => setConfigDraft({ ...configDraft, enabled: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-lg bg-[#090F1D] border border-slate-800 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Auto-Investigate Detected Incidents</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">Automatically trigger Stage 1 RCA &amp; Stage 2 Debugging when new incidents arrive.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={configDraft.autoInvestigateIncidents}
                    onChange={(e) => setConfigDraft({ ...configDraft, autoInvestigateIncidents: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-lg bg-[#090F1D] border border-slate-800 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Auto-Repair Authorized Websites</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">Allow autonomous crash recovery ONLY for ownership-verified authorized websites.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={configDraft.autoRepairAuthorizedWebsites}
                    onChange={(e) => setConfigDraft({ ...configDraft, autoRepairAuthorizedWebsites: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-lg bg-[#090F1D] border border-slate-800 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Auto-Rollback on Failure</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">Automatically invoke configured rollback endpoint or recommend rollback if recovery verification fails.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={configDraft.autoRollbackOnFailure}
                    onChange={(e) => setConfigDraft({ ...configDraft, autoRollbackOnFailure: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-lg bg-[#090F1D] border border-slate-800 cursor-pointer md:col-span-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Activity Logging</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">Record every HAWKEYE stage transition, authorization check, and repair outcome in persistent execution history.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={configDraft.activityLoggingEnabled}
                    onChange={(e) => setConfigDraft({ ...configDraft, activityLoggingEnabled: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500"
                  />
                </label>
              </div>

              {/* Allowed Repair Operations */}
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-200">Allowed Repair Operations</div>
                <p className="text-[11px] text-slate-400">
                  Global HAWKEYE policy intersected with each authorized website&apos;s per-site allowlist. Malware and spam issues remain detection-only regardless of this setting.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {ALL_RECOVERY_OPERATIONS.map((op) => {
                    const checked = configDraft.allowedRepairOperations.includes(op.id);
                    return (
                      <label
                        key={op.id}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-md border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'bg-sky-950/40 border-sky-500/40 text-sky-200'
                            : 'bg-[#090F1D] border-slate-800 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAllowedOp(op.id)}
                          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
                        />
                        <span>{op.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Numeric Limits & Integrations */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="hawkeye-max-attempts" className="block text-xs font-semibold text-slate-200 mb-1.5">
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
                    className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="hawkeye-timeout-sec" className="block text-xs font-semibold text-slate-200 mb-1.5">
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
                    className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="hawkeye-monitoring-integration" className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Monitoring Integration
                  </label>
                  <input
                    id="hawkeye-monitoring-integration"
                    type="text"
                    value={configDraft.monitoringIntegration}
                    onChange={(e) => setConfigDraft({ ...configDraft, monitoringIntegration: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="hawkeye-deployment-integration" className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Deployment / Infrastructure Integration
                  </label>
                  <input
                    id="hawkeye-deployment-integration"
                    type="text"
                    value={configDraft.deploymentIntegration}
                    onChange={(e) => setConfigDraft({ ...configDraft, deploymentIntegration: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400">
                  Operator Role: <strong className="font-mono text-sky-300 uppercase">{userRole}</strong>
                </span>
                <button
                  type="submit"
                  data-testid="hawkeye-save-config"
                  disabled={savingConfig || userRole === 'viewer'}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingConfig ? 'Saving Configuration...' : 'Save HAWKEYE Configuration'}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* TAB 1: UNIFIED PIPELINE & REPAIR */}
      {activeTab === 'pipeline' && (
        <div className="space-y-5">
          {/* Quick URL Investigation Strip */}
          <form
            onSubmit={handleRunHawkeyeWebsite}
            className="bg-[#0F172A] border border-slate-800 rounded-lg p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300 shrink-0">
              <Globe className="w-4 h-4 text-sky-400" />
              <span>Website Crash Investigation</span>
            </div>
            <input
              type="url"
              value={websiteUrlInput}
              onChange={(e) => setWebsiteUrlInput(e.target.value)}
              placeholder="Paste website URL (e.g. https://example.com) for HAWKEYE crash analysis & authorized recovery"
              aria-label="Website URL for HAWKEYE investigation"
              className="flex-1 px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={!enabled || busyAction !== null || userRole === 'viewer'}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Crosshair className="w-3.5 h-3.5" />
              {busyAction === 'hawkeye-url' ? 'Investigating...' : 'Investigate URL'}
            </button>
          </form>

          {/* Live 5-Stage Progress Strip */}
          {latestExecution && (
            <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    {hawkeyeStatus?.activeExecution ? 'Live HAWKEYE Stage Execution' : 'Latest HAWKEYE Stage Execution'}
                  </h2>
                  <p className="text-xs font-mono text-slate-400">
                    {latestExecution.executionId}
                    {latestExecution.incidentId ? ` · Incident: ${latestExecution.incidentId}` : ''}
                    {latestExecution.websiteUrl ? ` · URL: ${latestExecution.websiteUrl}` : ''}
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-sky-300">
                  {latestExecution.overallStatus}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {stageRows.map((row) => (
                  <div key={row.key} className="bg-[#090F1D] border border-slate-800 rounded-md p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-200 truncate">{row.label}</span>
                      <StageStatusIcon status={row.stage.status} />
                    </div>
                    <div className={`font-mono text-[11px] font-semibold ${stageTone(row.stage.status)}`}>
                      {formatStageLabel(row.stage.status)}
                    </div>
                    {row.stage.summary && (
                      <p className="text-[11px] text-slate-400 line-clamp-2" title={row.stage.summary}>
                        {row.stage.summary}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {!currentIncident ? (
            <div className="bg-[#0F172A] border border-slate-800 rounded-lg p-8 text-center text-sm text-slate-400">
              No incidents available in {operatingMode} mode. Ingest logs on Error Logs or scan a website URL above.
            </div>
          ) : (
            <>
              {/* Selected Incident & Unified Controls */}
              <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono">
                      <span className="text-sky-300 font-semibold">{currentIncident.id}</span>
                      <span>·</span>
                      <SeverityLabel severity={currentIncident.severity} />
                      <span>·</span>
                      <span>{currentIncident.service}</span>
                      <span>·</span>
                      <IncidentStatusLabel status={currentRepair?.status ?? currentIncident.status} />
                    </div>
                    <h2 className="text-base font-semibold text-slate-100">{currentIncident.title}</h2>
                    <p className="text-xs font-mono text-red-300 break-words">{currentIncident.errorMessage}</p>
                  </div>
                  {currentIncident.rca && (
                    <div className="shrink-0 md:text-right">
                      <div className="text-xs text-slate-400">RCA Confidence</div>
                      <div className="text-xl font-bold font-mono text-cyan-400 tabular-nums">
                        {currentIncident.rca.confidenceScore}%
                      </div>
                    </div>
                  )}
                </div>

                {/* Unified Action Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800/80">
                  <button
                    type="button"
                    data-testid="hawkeye-run-e2e"
                    onClick={handleRunHawkeyeIncident}
                    disabled={!enabled || busyAction !== null || userRole === 'viewer'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-45"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {busyAction === 'hawkeye-pipeline' ? 'Running HAWKEYE...' : 'Run HAWKEYE End-to-End'}
                  </button>

                  <button
                    type="button"
                    onClick={handleAnalyzeRootCause}
                    disabled={!enabled || busyAction !== null || userRole === 'viewer'}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-45"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Stage 1: Analyze RCA
                  </button>

                  <button
                    type="button"
                    onClick={handleGenerateFix}
                    disabled={!enabled || busyAction !== null || userRole === 'viewer'}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap disabled:opacity-45"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Stage 2: Debug &amp; Generate Fix
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewOpen(true)}
                    disabled={!currentRepair}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    Preview Diff
                  </button>

                  <button
                    type="button"
                    onClick={handleCreateBranch}
                    disabled={!currentRepair || busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    Create Repair Branch
                  </button>

                  <button
                    type="button"
                    onClick={handleRunTests}
                    disabled={!currentRepair || busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-cyan-700 hover:bg-cyan-600 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Run Sandbox Tests
                  </button>

                  <button
                    type="button"
                    onClick={() => currentRepair && setConfirmAction({ type: 'approve', repairId: currentRepair.id })}
                    disabled={
                      !currentRepair ||
                      currentRepair.testResult?.overallStatus !== 'PASSED' ||
                      Boolean(currentRepair.approvedAt) ||
                      busyAction !== null
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Approve Repair
                  </button>

                  <button
                    type="button"
                    onClick={() => currentRepair && setConfirmAction({ type: 'staging', repairId: currentRepair.id })}
                    disabled={!currentRepair || !currentRepair.approvedAt || activeRepairMode === 'SUGGEST_ONLY' || busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-sky-700 hover:bg-sky-600 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    Apply to Staging
                  </button>

                  <button
                    type="button"
                    onClick={() => currentRepair && setConfirmAction({ type: 'production', repairId: currentRepair.id })}
                    disabled={!currentRepair || !currentRepair.approvedAt || activeRepairMode === 'SUGGEST_ONLY' || busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    Deploy Production
                  </button>

                  <button
                    type="button"
                    onClick={() => currentRepair && setConfirmAction({ type: 'rollback', repairId: currentRepair.id })}
                    disabled={!currentRepair || busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-red-700 hover:bg-red-600 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Roll Back
                  </button>

                  <button
                    type="button"
                    onClick={() => setReportOpen(true)}
                    disabled={!currentRepair}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Repair Report
                  </button>
                </div>
              </section>

              {/* LEARNING AGENT ADAPTIVE INTELLIGENCE SUPPORT FOR HAWKEYE */}
              <HistoricalIncidentComparison incidentId={currentIncident.id} compact />

              {/* STAGE 1: ROOT CAUSE ANALYSIS */}
              <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                  <h3 className="text-sm font-semibold text-slate-100">Stage 1 — Root Cause Analysis</h3>
                  {currentIncident.rca && (
                    <span className="font-mono text-xs text-slate-500">{currentIncident.rca.modelUsed}</span>
                  )}
                </div>

                {!currentIncident.rca ? (
                  <p className="text-xs text-slate-400">
                    Stage 1 Root Cause Analysis has not run for {currentIncident.id} yet. Click &quot;Run HAWKEYE End-to-End&quot; or &quot;Stage 1: Analyze RCA&quot;.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 space-y-4">
                      <div className="space-y-2">
                        <p className="text-sm text-slate-200 leading-relaxed">{currentIncident.rca.primaryRootCause}</p>
                        <div className="text-xs text-slate-400 space-y-1">
                          <div><strong className="text-slate-300">Summary:</strong> {currentIncident.rca.errorSummary}</div>
                          {currentIncident.rca.suggestedSolution && (
                            <div><strong className="text-emerald-300">Suggested Solution:</strong> <span className="text-slate-200">{currentIncident.rca.suggestedSolution}</span></div>
                          )}
                          {currentIncident.rca.affectedFiles && currentIncident.rca.affectedFiles.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <strong className="text-slate-300">Affected Files:</strong>
                              {currentIncident.rca.affectedFiles.map((file) => (
                                <code key={file} className="px-2 py-0.5 bg-[#090F1D] border border-slate-700 rounded font-mono text-[11px] text-sky-300">
                                  {file}
                                </code>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5 space-y-2">
                          <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Confirmed Log Evidence</span>
                          </div>
                          <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                            {currentIncident.rca.confirmedEvidence.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5 space-y-2">
                          <div className="flex items-center gap-1.5 text-amber-400 text-xs font-semibold">
                            <HelpCircle className="w-3.5 h-3.5" />
                            <span>Hypotheses &amp; Alternatives</span>
                          </div>
                          <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                            {currentIncident.rca.hypotheses.map((item, idx) => (
                              <li key={`h-${idx}`}>{item}</li>
                            ))}
                            {currentIncident.rca.alternativeHypotheses.map((item, idx) => (
                              <li key={`a-${idx}`} className="text-slate-400">{item}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5 space-y-1.5 text-xs font-mono text-slate-300">
                        <div className="font-sans font-semibold text-slate-200 mb-1">Timestamps</div>
                        <div>First Seen: {new Date(currentIncident.firstSeenAt).toLocaleString()}</div>
                        <div>Last Seen: {new Date(currentIncident.lastSeenAt).toLocaleString()}</div>
                        <div>Analyzed: {new Date(currentIncident.rca.analyzedAt).toLocaleString()}</div>
                      </div>
                      {currentIncident.similarHistoricalFixes.length > 0 && (
                        <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5 space-y-2">
                          <div className="text-xs font-semibold text-slate-200">Similar Historical Fixes</div>
                          {currentIncident.similarHistoricalFixes.map((match) => (
                            <div key={match.fixId} className="text-xs border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                              <div className="flex justify-between font-mono text-[11px]">
                                <span className="text-sky-300">{match.incidentId}</span>
                                <span className="text-cyan-400">{match.similarityScore}% match</span>
                              </div>
                              <div className="text-slate-300 mt-0.5">{match.repairAction}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* STAGE 2: AI DEBUGGING & PATCH SYNTHESIS */}
              <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                  <h3 className="text-sm font-semibold text-slate-100">Stage 2 — AI Debugging &amp; Repair Planning</h3>
                  {currentIncident.debugging && (
                    <span className="font-mono text-xs text-sky-300">
                      {currentIncident.debugging.problematicCodeLocation}
                    </span>
                  )}
                </div>

                {!currentIncident.debugging ? (
                  <p className="text-xs text-slate-400">
                    Stage 2 AI Debugging has not generated a patch for {currentIncident.id} yet.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="font-semibold text-slate-400">Why the Error Occurs</span>
                        <p className="text-slate-200 mt-1">{currentIncident.debugging.whyErrorOccurs}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-400">Expected Result</span>
                        <p className="text-emerald-300 mt-1">{currentIncident.debugging.expectedResult}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md overflow-hidden">
                        <div className="px-3.5 py-2 bg-[#0B1222] border-b border-slate-800 text-xs font-semibold text-red-300">
                          Original / Problematic Code
                        </div>
                        <pre className="p-3.5 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
                          {currentIncident.debugging.beforeSnippet}
                        </pre>
                      </div>
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md overflow-hidden">
                        <div className="px-3.5 py-2 bg-[#0B1222] border-b border-slate-800 text-xs font-semibold text-emerald-400">
                          Suggested Corrected Code
                        </div>
                        <pre className="p-3.5 text-xs font-mono text-emerald-200 overflow-x-auto leading-relaxed">
                          {currentIncident.debugging.suggestedCode}
                        </pre>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-4 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                          <Terminal className="w-3.5 h-3.5 text-sky-400" />
                          <span>Debugging Commands</span>
                        </div>
                        <div className="space-y-1.5">
                          {currentIncident.debugging.debuggingCommands.map((cmd, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between gap-2 bg-[#070C17] border border-slate-800 rounded px-3 py-1.5 font-mono text-xs text-slate-200"
                            >
                              <code className="truncate">{cmd}</code>
                              <button
                                type="button"
                                onClick={() => copyCommand(cmd, idx)}
                                aria-label={`Copy debugging command ${idx + 1}`}
                                className="text-slate-400 hover:text-sky-400 shrink-0"
                              >
                                {copiedIdx === idx ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-4 space-y-2.5">
                        <div className="text-xs font-semibold text-slate-200">Verification Checklist &amp; Side Effects</div>
                        <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                          {currentIncident.debugging.verificationChecklist.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                        {currentIncident.debugging.possibleSideEffects.length > 0 && (
                          <div className="pt-2 border-t border-slate-800">
                            <div className="text-[11px] font-semibold text-amber-400 mb-1">Possible Side Effects</div>
                            <ul className="space-y-1 text-xs text-slate-400 list-disc pl-4">
                              {currentIncident.debugging.possibleSideEffects.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* STAGE 3: AUTO-REPAIR & 13-STEP CONTROLLED WORKFLOW */}
              <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                  <h3 className="text-sm font-semibold text-slate-100">Stage 3 — Auto-Repair &amp; Recovery Verification</h3>
                  {currentRepair && <span className="font-mono text-xs text-sky-300">{currentRepair.id}</span>}
                </div>

                {!currentRepair ? (
                  <p className="text-xs text-slate-400">
                    Run Stage 2 or &quot;Run HAWKEYE End-to-End&quot; to initialize an isolated repair candidate and 13-step safety workflow.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5">
                        <div className="text-[11px] text-slate-400">Repair Eligibility</div>
                        <div className={`mt-1 text-xs font-semibold font-mono ${currentRepair.eligible ? 'text-emerald-400' : 'text-red-400'}`}>
                          {currentRepair.eligible ? 'ELIGIBLE' : 'BLOCKED BY POLICY'}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1">{currentRepair.eligibilityReason}</p>
                      </div>
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5">
                        <div className="text-[11px] text-slate-400">Backup Snapshot</div>
                        <div className="mt-1 text-xs font-semibold font-mono text-sky-300">{currentRepair.backupStatus}</div>
                        <p className="text-[11px] text-slate-400 mt-1 font-mono truncate">ID: {currentRepair.backupId ?? 'None'}</p>
                      </div>
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5">
                        <div className="text-[11px] text-slate-400">Repository &amp; Branch</div>
                        <div className="mt-1 text-xs font-semibold font-mono text-slate-200 truncate">{currentRepair.branchName ?? 'Isolated Sandbox'}</div>
                        <p className="text-[11px] text-slate-400 mt-1">
                          {currentRepair.repositoryConnected ? (
                            'GitHub Connected'
                          ) : (
                            <button type="button" onClick={() => setActiveNav('integrations')} className="text-amber-400 hover:underline">
                              Connect GitHub Integration
                            </button>
                          )}
                        </p>
                      </div>
                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-3.5">
                        <div className="text-[11px] text-slate-400">Sandbox Test Result</div>
                        <div
                          className={`mt-1 text-xs font-semibold font-mono ${
                            currentRepair.testResult?.overallStatus === 'PASSED'
                              ? 'text-emerald-400'
                              : currentRepair.testResult?.overallStatus === 'FAILED'
                                ? 'text-red-400'
                                : 'text-amber-400'
                          }`}
                        >
                          {currentRepair.testResult?.overallStatus ?? 'NOT RUN'}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1">
                          {currentRepair.approvedBy ? `Approved by ${currentRepair.approvedBy}` : 'Human approval pending'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      <div className="space-y-3">
                        <div className="bg-[#090F1D] border border-slate-800 rounded-md p-4 space-y-2.5">
                          <h4 className="text-xs font-semibold text-slate-200">Isolated Sandbox Verification Checks</h4>
                          {!currentRepair.testResult ? (
                            <p className="text-xs text-slate-400">Click &quot;Run Sandbox Tests&quot; to validate syntax, build transform, and safety rules.</p>
                          ) : (
                            <div className="space-y-2">
                              {currentRepair.testResult.checks.map((chk, idx) => (
                                <div key={idx} className="p-2.5 bg-[#070C17] border border-slate-800 rounded flex items-start justify-between gap-2">
                                  <div className="space-y-0.5">
                                    <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                                      {chk.status === 'PASSED' ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                      ) : (
                                        <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                      )}
                                      <span>{chk.name}</span>
                                    </div>
                                    <p className="text-[11px] text-slate-400">{chk.details}</p>
                                  </div>
                                  <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">{chk.durationMs}ms</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="bg-[#090F1D] border border-slate-800 rounded-md p-4 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-200">Proposed Patch Diff</span>
                            <span className="font-mono text-sky-300">{currentRepair.filesAffected.join(', ')}</span>
                          </div>
                          <pre className="p-3 text-xs font-mono bg-[#070C17] border border-slate-800 rounded text-slate-300 overflow-x-auto max-h-56">
                            {currentRepair.diffPreview}
                          </pre>
                        </div>
                      </div>

                      <div className="bg-[#090F1D] border border-slate-800 rounded-md p-4">
                        <h4 className="text-xs font-semibold text-slate-200 mb-2.5">13-Step Controlled Auto-Repair Workflow</h4>
                        <ol className="space-y-1.5">
                          {currentRepair.workflowSteps.map((st) => (
                            <li key={st.step} className="flex items-start justify-between gap-3 py-1 border-b border-slate-800/60 last:border-b-0 text-xs">
                              <div className="flex items-start gap-2 min-w-0">
                                <span className="font-mono text-slate-500 w-5 shrink-0 tabular-nums">
                                  {String(st.step).padStart(2, '0')}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-200">{st.title}</div>
                                  <div className="text-slate-400 text-[11px]">{st.details}</div>
                                </div>
                              </div>
                              <span
                                className={`font-mono text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                  st.status === 'COMPLETED'
                                    ? 'text-emerald-400'
                                    : st.status === 'IN_PROGRESS'
                                      ? 'text-sky-400'
                                      : st.status === 'FAILED' || st.status === 'BLOCKED'
                                        ? 'text-red-400'
                                        : 'text-slate-500'
                                }`}
                              >
                                {st.status}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}

          {/* HAWKEYE Execution History Table */}
          {hawkeyeStatus && hawkeyeStatus.history.length > 0 && (
            <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">HAWKEYE Execution History</h3>
                <span className="font-mono text-xs text-slate-500">{hawkeyeStatus.history.length} executions</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0B1222] border-b border-slate-800 text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Execution ID</th>
                      <th className="py-2.5 px-4 font-medium">Target</th>
                      <th className="py-2.5 px-4 font-medium">Trigger</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium">Result Summary</th>
                      <th className="py-2.5 px-4 font-medium">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {hawkeyeStatus.history.slice(0, 12).map((run) => (
                      <tr key={run.executionId} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-mono text-sky-300 whitespace-nowrap">{run.executionId}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-200 max-w-xs truncate">
                          {run.websiteUrl || run.incidentId || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">{run.triggerSource}</td>
                        <td className="py-2.5 px-4 font-mono font-semibold whitespace-nowrap">
                          <span
                            className={
                              run.overallStatus === 'COMPLETED'
                                ? 'text-emerald-400'
                                : run.overallStatus === 'FAILED'
                                  ? 'text-red-400'
                                  : 'text-amber-400'
                            }
                          >
                            {run.overallStatus}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-300 max-w-md truncate" title={run.resultSummary}>
                          {run.resultSummary}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                          {new Date(run.startedAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Preview Code Changes Modal */}
      {previewOpen && currentRepair && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75" role="dialog" aria-modal="true" aria-label="Code Changes Preview">
          <div className="w-full max-w-5xl bg-[#0F172A] border border-slate-700 rounded-lg p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Code Changes Preview — {currentRepair.filesAffected.join(', ')}</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Isolated workspace preview. Original source files are never overwritten without explicit human approval.
                </p>
              </div>
              <button type="button" onClick={() => setPreviewOpen(false)} aria-label="Close code diff preview" className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-800 rounded-md overflow-hidden bg-[#090F1D]">
                <div className="px-3 py-2 text-xs font-semibold text-red-300 border-b border-slate-800 bg-[#0B1222]">
                  Original Code Snapshot (Backup {currentRepair.backupId})
                </div>
                <pre className="p-3.5 text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
                  {currentRepair.originalCodeSnapshot}
                </pre>
              </div>
              <div className="border border-slate-800 rounded-md overflow-hidden bg-[#090F1D]">
                <div className="px-3 py-2 text-xs font-semibold text-emerald-400 border-b border-slate-800 bg-[#0B1222]">
                  Proposed Modified Code
                </div>
                <pre className="p-3.5 text-xs font-mono text-emerald-200 overflow-x-auto whitespace-pre-wrap">
                  {currentRepair.proposedCode}
                </pre>
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-400 mb-1.5">Unified Patch Diff</div>
              <pre className="p-4 text-xs font-mono bg-[#090F1D] border border-slate-800 rounded text-slate-200 overflow-x-auto whitespace-pre-wrap">
                {currentRepair.diffPreview}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Repair Report Modal */}
      {reportOpen && currentRepair && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75" role="dialog" aria-modal="true" aria-label="Repair Report">
          <div className="w-full max-w-2xl bg-[#0F172A] border border-slate-700 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-100">HAWKEYE Repair Report — {currentRepair.id}</h2>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close repair report" className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-slate-300 font-mono bg-[#090F1D] p-4 rounded border border-slate-800">
              <div>Incident: {currentRepair.incidentId}</div>
              <div>Status: {currentRepair.status}</div>
              <div>Backup ID: {currentRepair.backupId} ({currentRepair.backupStatus})</div>
              <div>Branch: {currentRepair.branchName ?? 'Isolated Sandbox'}</div>
              <div>Approved By: {currentRepair.approvedBy ?? 'Not approved'}</div>
              <div>Applied Target: {currentRepair.appliedTarget ?? 'Not applied'}</div>
              {currentRepair.rolledBackAt && <div>Rolled Back: {new Date(currentRepair.rolledBackAt).toLocaleString()} ({currentRepair.rollbackReason})</div>}
            </div>
            <p className="text-sm text-slate-200">{currentRepair.repairReport ?? 'Run sandbox tests to generate a full verification report.'}</p>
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
