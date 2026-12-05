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
  if (status === 'IN_PROGRESS' || status === 'EXECUTING') return 'text-[#16B9F4]';
  if (status === 'FAILED') return 'text-red-400';
  if (status === 'CANCELLED' || status === 'WAITING') return 'text-amber-300';
  return 'text-slate-400';
}

function StageIcon({ status }: { status: HawkeyeStageState }) {
  if (status === 'COMPLETED' || status === 'SUCCESSFUL') {
    return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
  }
  if (status === 'IN_PROGRESS' || status === 'EXECUTING') {
    return <Loader2 className="w-4 h-4 text-[#16B9F4] animate-spin shrink-0" />;
  }
  if (status === 'FAILED') {
    return <XCircle className="w-4 h-4 text-red-400 shrink-0" />;
  }
  if (status === 'CANCELLED' || status === 'WAITING') {
    return <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />;
  }
  return <Clock className="w-4 h-4 text-slate-500 shrink-0" />;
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
      showToast(
        res.cancelled ? 'info' : 'error',
        res.cancelled ? 'Cancelled active HAWKEYE execution.' : 'No active execution to cancel.'
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to cancel active run.');
    } finally {
      setCancelling(false);
    }
  };

  const statusColor =
    runtimeStatus === 'RUNNING'
      ? 'text-[#16B9F4]'
      : runtimeStatus === 'DISABLED'
        ? 'text-amber-300'
        : runtimeStatus === 'CANCELLING'
          ? 'text-amber-300'
          : 'text-emerald-400';

  const statusDot =
    runtimeStatus === 'RUNNING'
      ? 'bg-[#16B9F4]'
      : runtimeStatus === 'DISABLED'
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  const statusLabel =
    runtimeStatus === 'RUNNING'
      ? 'Running'
      : runtimeStatus === 'DISABLED'
        ? 'Disabled'
        : runtimeStatus === 'CANCELLING'
          ? 'Cancelling'
          : 'Ready';

  const stageRows = currentExec
    ? [
        { key: 'rootCauseAnalysis', label: 'Root Cause', stage: currentExec.stages.rootCauseAnalysis },
        { key: 'aiDebugging', label: 'Debugging', stage: currentExec.stages.aiDebugging },
        { key: 'repairPlanning', label: 'Planning', stage: currentExec.stages.repairPlanning },
        { key: 'autoRepair', label: 'Auto-Repair', stage: currentExec.stages.autoRepair },
        { key: 'recoveryVerification', label: 'Verification', stage: currentExec.stages.recoveryVerification },
      ]
    : [];

  return (
    <div
      data-agent-id="HAWKEYE_AGENT"
      data-testid="hawkeye-control-card"
      className="surface-elevated p-5 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className={`w-10 h-10 rounded-[12px] flex items-center justify-center border shrink-0 ${
              enabled
                ? 'bg-[#16B9F4]/12 border-[#16B9F4]/30 text-[#16B9F4]'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            <Crosshair className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-[18px] font-semibold text-[#F1F5FA]">HAWKEYE</h2>
              <span
                data-testid="hawkeye-status-badge"
                className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${statusColor}`}
              >
                <span className={`w-2 h-2 rounded-full ${statusDot}`} aria-hidden="true" />
                {statusLabel}
              </span>
            </div>
            <p className="text-[13.5px] text-[#94A3B8]">
              Unified Root Cause Analysis, AI Debugging, and Authorized Auto-Repair agent.
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {hawkeyeStatus?.activeExecution && (
            <button
              type="button"
              onClick={handleCancelActive}
              disabled={cancelling || userRole === 'viewer'}
              className="inline-flex items-center gap-1.5 px-3.5 h-10 text-[13px] font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/35 rounded-[10px] transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              <span>{cancelling ? 'Cancelling...' : 'Cancel Run'}</span>
            </button>
          )}

          <div className="flex items-center gap-3 px-3.5 h-10 rounded-[10px] bg-[#0B1220] border border-slate-800/80">
            <span className="text-[13px] font-medium text-slate-300 whitespace-nowrap">
              {enabled ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Enable or disable HAWKEYE AI Agent"
              data-testid="hawkeye-enable-toggle"
              disabled={toggling || userRole === 'viewer'}
              onClick={handleToggle}
              className={`tactile-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent focus:outline-none focus:ring-2 focus:ring-[#16B9F4] disabled:opacity-45 ${
                enabled ? 'bg-emerald-500' : 'bg-slate-700'
              }`}
            >
              <span
                aria-hidden="true"
                className={`tactile-switch-thumb pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenWorkspace}
            className="btn-primary-tactile inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap"
          >
            <span>Open HAWKEYE</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Compact Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#94A3B8]">Incidents Analyzed</div>
          <div
            data-testid="hawkeye-metric-analyzed"
            className="mt-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#F1F5FA]"
          >
            {metrics.totalIncidentsAnalyzed}
          </div>
        </div>
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#94A3B8]">Successful Repairs</div>
          <div
            data-testid="hawkeye-metric-success"
            className="mt-1.5 font-mono text-[22px] font-semibold tabular-nums text-emerald-400"
          >
            {metrics.successfulRepairs}
          </div>
        </div>
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#94A3B8]">Failed Repairs</div>
          <div
            data-testid="hawkeye-metric-failed"
            className="mt-1.5 font-mono text-[22px] font-semibold tabular-nums text-red-400"
          >
            {metrics.failedRepairs}
          </div>
        </div>
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#94A3B8]">Last Execution</div>
          <div className="mt-2 font-mono text-[13px] font-medium text-slate-200 truncate">
            {hawkeyeStatus?.lastExecutionAt
              ? new Date(hawkeyeStatus.lastExecutionAt).toLocaleString()
              : 'No runs yet'}
          </div>
        </div>
      </div>

      {/* Current Activity Footer */}
      <div className="pt-3 border-t border-slate-800/75 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 text-[13.5px]">
          <Activity className={`w-4 h-4 shrink-0 ${enabled ? 'text-[#16B9F4]' : 'text-amber-300'}`} />
          <span data-testid="hawkeye-current-activity" className="text-slate-300 truncate">
            {hawkeyeStatus?.currentActivity ?? 'Standing by for incident diagnostics'}
          </span>
        </div>

        <button
          type="button"
          data-testid="hawkeye-expand-activity"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#16B9F4] hover:text-sky-300 shrink-0 whitespace-nowrap"
        >
          <span>{expanded ? 'Hide stage details' : 'View latest stages'}</span>
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {/* Optional Expanded Stages */}
      {expanded && (
        <div data-testid="hawkeye-live-activity-panel" className="pt-4 border-t border-slate-800/75 space-y-4">
          {currentExec ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {stageRows.map((item) => (
                <div key={item.key} className="surface-inset p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#F1F5FA] truncate">{item.label}</span>
                    <StageIcon status={item.stage.status} />
                  </div>
                  <div className={`text-[12.5px] font-medium ${stageTone(item.stage.status)}`}>
                    {formatStageStateLabel(item.stage.status)}
                  </div>
                  {item.stage.summary && (
                    <p className="text-[12px] text-[#94A3B8] line-clamp-2" title={item.stage.summary}>
                      {item.stage.summary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="surface-inset p-4 text-[13.5px] text-[#94A3B8]">
              No HAWKEYE executions recorded yet in this mode.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
