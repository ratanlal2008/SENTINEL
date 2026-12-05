import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  Loader2,
  Settings2,
  Square,
  XCircle,
} from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { HawkeyeExecutionRecord, HawkeyeStageState } from '../shared/types';

function formatStageStateLabel(status: HawkeyeStageState): string {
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

function StageIcon({ status }: { status: HawkeyeStageState }) {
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

interface HawkeyeControlCardProps {
  onOpenWorkspace: () => void;
}

export const HawkeyeControlCard: React.FC<HawkeyeControlCardProps> = ({ onOpenWorkspace }) => {
  const { hawkeyeStatus, toggleHawkeyeEnabled, refreshHawkeyeStatus, userRole, showToast } = useSentinel();
  const [expanded, setExpanded] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const enabled = hawkeyeStatus?.enabled ?? true;
  const runtimeStatus = hawkeyeStatus?.runtimeStatus ?? (enabled ? 'IDLE' : 'DISABLED');
  const metrics = hawkeyeStatus?.metrics ?? {
    totalIncidentsAnalyzed: 0,
    successfulRepairs: 0,
    failedRepairs: 0,
  };
  const currentExec: HawkeyeExecutionRecord | null =
    hawkeyeStatus?.activeExecution ?? hawkeyeStatus?.history?.[0] ?? null;

  const handleToggle = async () => {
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
      showToast(res.cancelled ? 'info' : 'error', res.cancelled ? 'Cancelled active HAWKEYE execution.' : 'No active execution to cancel.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to cancel active run.');
    } finally {
      setCancelling(false);
    }
  };

  const statusColor =
    runtimeStatus === 'RUNNING'
      ? 'text-cyan-400'
      : runtimeStatus === 'DISABLED'
        ? 'text-amber-400'
        : runtimeStatus === 'CANCELLING'
          ? 'text-amber-300'
          : 'text-emerald-400';

  const statusLabel =
    runtimeStatus === 'RUNNING'
      ? 'RUNNING'
      : runtimeStatus === 'DISABLED'
        ? 'DISABLED'
        : runtimeStatus === 'CANCELLING'
          ? 'CANCELLING'
          : 'ENABLED · READY';

  const stageRows = currentExec
    ? [
        { key: 'rootCauseAnalysis', label: 'Root Cause Analysis', stage: currentExec.stages.rootCauseAnalysis },
        { key: 'aiDebugging', label: 'AI Debugging', stage: currentExec.stages.aiDebugging },
        { key: 'repairPlanning', label: 'Repair Planning', stage: currentExec.stages.repairPlanning },
        { key: 'autoRepair', label: 'Auto-Repair', stage: currentExec.stages.autoRepair },
        { key: 'recoveryVerification', label: 'Recovery Verification', stage: currentExec.stages.recoveryVerification },
      ]
    : [];

  return (
    <div
      data-agent-id="HAWKEYE_AGENT"
      data-testid="hawkeye-control-card"
      className={`md:col-span-2 xl:col-span-3 rounded-lg border p-5 space-y-4 transition-colors ${
        enabled
          ? 'bg-[#091224] border-sky-500/40'
          : 'bg-[#090F1D] border-amber-500/35'
      }`}
    >
      {/* Card Header + Real Enable/Disable Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className={`w-8 h-8 rounded-md flex items-center justify-center border shrink-0 ${
              enabled
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-400'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
            }`}>
              <Crosshair className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-bold text-slate-100 tracking-tight">HAWKEYE</h3>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">
                  UNIFIED RCA · DEBUGGING · AUTO-REPAIR
                </span>
                <span data-testid="hawkeye-status-badge" className={`font-mono text-xs font-semibold ${statusColor}`}>
                  {statusLabel}
                </span>
              </div>
              <p className="text-xs text-slate-300 font-medium">
                Intelligent Root Cause Analysis, Debugging &amp; Autonomous Repair Agent
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed max-w-4xl pt-1">
            {hawkeyeStatus?.description ??
              'HAWKEYE is the central intelligent agent responsible for investigating website crashes, identifying root causes, analyzing technical errors, generating debugging solutions, and executing authorized automatic website recovery operations.'}
          </p>
        </div>

        {/* Real Backend Enable/Disable Control */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {hawkeyeStatus?.activeExecution && (
            <button
              type="button"
              onClick={handleCancelActive}
              disabled={cancelling || userRole === 'viewer'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40 rounded-md transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              {cancelling ? 'Cancelling...' : 'Cancel Active Run'}
            </button>
          )}
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-[#0B1222] border border-slate-800">
            <span className="text-xs font-medium text-slate-300">
              {enabled ? 'HAWKEYE Enabled' : 'HAWKEYE Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Enable or disable HAWKEYE AI Agent"
              data-testid="hawkeye-enable-toggle"
              disabled={toggling || userRole === 'viewer'}
              onClick={handleToggle}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50 ${
                enabled ? 'bg-emerald-500' : 'bg-slate-700'
              }`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Real Operational Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-md p-3">
          <div className="text-[11px] text-slate-400">Total Incidents Analyzed</div>
          <div data-testid="hawkeye-metric-analyzed" className="mt-1 font-mono text-lg font-bold text-slate-100">
            {metrics.totalIncidentsAnalyzed}
          </div>
        </div>
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-md p-3">
          <div className="text-[11px] text-slate-400">Successful Repairs</div>
          <div data-testid="hawkeye-metric-success" className="mt-1 font-mono text-lg font-bold text-emerald-400">
            {metrics.successfulRepairs}
          </div>
        </div>
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-md p-3">
          <div className="text-[11px] text-slate-400">Failed Repairs</div>
          <div data-testid="hawkeye-metric-failed" className="mt-1 font-mono text-lg font-bold text-red-400">
            {metrics.failedRepairs}
          </div>
        </div>
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-md p-3">
          <div className="text-[11px] text-slate-400">Last Execution Time</div>
          <div className="mt-1 font-mono text-xs font-medium text-slate-200 truncate">
            {hawkeyeStatus?.lastExecutionAt
              ? new Date(hawkeyeStatus.lastExecutionAt).toLocaleString()
              : 'No runs yet'}
          </div>
        </div>
      </div>

      {/* Current Activity + Footer Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0 text-xs">
          <Activity className={`w-3.5 h-3.5 shrink-0 ${enabled ? 'text-sky-400' : 'text-amber-400'}`} />
          <span className="text-slate-400 shrink-0">Current Activity:</span>
          <span data-testid="hawkeye-current-activity" className="text-slate-200 font-mono truncate">
            {hawkeyeStatus?.currentActivity ?? 'Loading HAWKEYE runtime state...'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            data-testid="hawkeye-expand-activity"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-md transition-colors"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{expanded ? 'Hide Live Activity Panel' : 'Live Activity & Stage Progress'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Open HAWKEYE</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Expandable HAWKEYE Live Activity Panel (Real Backend Stage Progress + History) */}
      {expanded && (
        <div
          data-testid="hawkeye-live-activity-panel"
          className="pt-4 border-t border-slate-800 space-y-4"
        >
          {currentExec ? (
            <div className="bg-[#0B1222] border border-slate-800 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-semibold text-slate-100">
                    {hawkeyeStatus?.activeExecution ? 'Active HAWKEYE Execution' : 'Latest HAWKEYE Execution'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Execution: {currentExec.executionId}</span>
                    {currentExec.incidentId && <span>Incident: {currentExec.incidentId}</span>}
                    {currentExec.websiteUrl && <span className="text-sky-300">URL: {currentExec.websiteUrl}</span>}
                    <span>Stage: {currentExec.currentStage}</span>
                  </div>
                </div>
                <span
                  className={`font-mono text-xs font-semibold ${
                    currentExec.overallStatus === 'COMPLETED'
                      ? 'text-emerald-400'
                      : currentExec.overallStatus === 'RUNNING'
                        ? 'text-cyan-400'
                        : currentExec.overallStatus === 'FAILED'
                          ? 'text-red-400'
                          : 'text-amber-400'
                  }`}
                >
                  {currentExec.overallStatus}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                {stageRows.map((item) => (
                  <div
                    key={item.key}
                    className="bg-[#070C17] border border-slate-800/90 rounded-md p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-200 truncate">{item.label}</span>
                      <StageIcon status={item.stage.status} />
                    </div>
                    <div className={`font-mono text-[11px] font-semibold ${stageTone(item.stage.status)}`}>
                      {formatStageStateLabel(item.stage.status)}
                    </div>
                    {item.stage.summary && (
                      <p className="text-[11px] text-slate-400 line-clamp-2" title={item.stage.summary}>
                        {item.stage.summary}
                      </p>
                    )}
                    {item.stage.error && (
                      <p className="text-[11px] text-red-400 line-clamp-2" title={item.stage.error}>
                        {item.stage.error}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 pt-1">
                <span>
                  Started: {new Date(currentExec.startedAt).toLocaleString()}
                  {currentExec.completedAt ? ` · Completed: ${new Date(currentExec.completedAt).toLocaleString()}` : ''}
                </span>
                <span className="text-slate-300">{currentExec.resultSummary}</span>
              </div>
              {currentExec.rollbackRecommended && (
                <div className="px-3 py-2 rounded bg-red-950/30 border border-red-500/40 text-xs text-red-300">
                  Rollback recommended: recovery check did not confirm full restoration. Open HAWKEYE Workspace to review or execute rollback.
                </div>
              )}
            </div>
          ) : (
            <div className="bg-[#0B1222] border border-slate-800 rounded-lg p-4 text-xs text-slate-400">
              No HAWKEYE executions recorded in this operating mode yet. Paste a website URL in Sentinel AI or select an incident in the HAWKEYE Workspace to run the coordinated pipeline.
            </div>
          )}

          {/* Agent Activity History */}
          {hawkeyeStatus && hawkeyeStatus.history.length > 0 && (
            <div className="bg-[#0B1222] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">HAWKEYE Agent Activity History</span>
                <span className="font-mono text-[11px] text-slate-500">{hawkeyeStatus.history.length} recent</span>
              </div>
              <div className="divide-y divide-slate-800/70 max-h-56 overflow-y-auto">
                {hawkeyeStatus.history.slice(0, 8).map((run) => (
                  <div key={run.executionId} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono text-slate-200 truncate">
                        {run.websiteUrl || run.incidentId || run.executionId}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">{run.resultSummary}</div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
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
                      <span className="text-slate-500">{new Date(run.startedAt).toLocaleTimeString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
