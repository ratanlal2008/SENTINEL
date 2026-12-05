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
  if (status === 'COMPLETED' || status === 'SUCCESSFUL') return 'text-[#22C55E]';
  if (status === 'IN_PROGRESS' || status === 'EXECUTING') return 'text-[#F97316]';
  if (status === 'FAILED') return 'text-[#EF4444]';
  if (status === 'CANCELLED' || status === 'WAITING') return 'text-[#F97316]';
  return 'text-[#B3B3B3]';
}

function StageIcon({ status }: { status: HawkeyeStageState }) {
  if (status === 'COMPLETED' || status === 'SUCCESSFUL') {
    return <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />;
  }
  if (status === 'IN_PROGRESS' || status === 'EXECUTING') {
    return <Loader2 className="w-4 h-4 text-[#F97316] animate-spin shrink-0" />;
  }
  if (status === 'FAILED') {
    return <XCircle className="w-4 h-4 text-[#EF4444] shrink-0" />;
  }
  if (status === 'CANCELLED' || status === 'WAITING') {
    return <AlertTriangle className="w-4 h-4 text-[#F97316] shrink-0" />;
  }
  return <Clock className="w-4 h-4 text-[#8A8A8A] shrink-0" />;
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
      ? 'text-[#F97316]'
      : runtimeStatus === 'DISABLED'
        ? 'text-[#F97316]'
        : runtimeStatus === 'CANCELLING'
          ? 'text-[#F97316]'
          : 'text-[#22C55E]';

  const statusDot =
    runtimeStatus === 'RUNNING'
      ? 'bg-[#F97316]'
      : runtimeStatus === 'DISABLED'
        ? 'bg-[#F97316]'
        : 'bg-[#22C55E]';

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
                ? 'bg-[#F97316]/12 border-[#F97316]/30 text-[#F97316]'
                : 'bg-[#F97316]/10 border-[#F97316]/30 text-[#F97316]'
            }`}
          >
            <Crosshair className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-[18px] font-semibold text-[#F5F5F5]">HAWKEYE</h2>
              <span
                data-testid="hawkeye-status-badge"
                className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${statusColor}`}
              >
                <span className={`w-2 h-2 rounded-full ${statusDot}`} aria-hidden="true" />
                {statusLabel}
              </span>
            </div>
            <p className="text-[13.5px] text-[#B3B3B3]">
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
              className="inline-flex items-center gap-1.5 px-3.5 h-10 text-[13px] font-medium bg-[#EF4444]/15 hover:bg-[#EF4444]/25 text-[#EF4444] border border-[#EF4444]/35 rounded-[10px] transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              <span>{cancelling ? 'Cancelling...' : 'Cancel Run'}</span>
            </button>
          )}

          <div className="flex items-center gap-3 px-3.5 h-10 rounded-[10px] bg-[#1A1A1A] border border-[#383838]">
            <span className="text-[13px] font-medium text-[#B3B3B3] whitespace-nowrap">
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
              className={`tactile-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:opacity-45 ${
                enabled ? 'bg-[#22C55E]' : 'bg-[#383838]'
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
          <div className="text-[12.5px] text-[#B3B3B3]">Incidents Analyzed</div>
          <div
            data-testid="hawkeye-metric-analyzed"
            className="mt-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#F5F5F5]"
          >
            {metrics.totalIncidentsAnalyzed}
          </div>
        </div>
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#B3B3B3]">Successful Repairs</div>
          <div
            data-testid="hawkeye-metric-success"
            className="mt-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#22C55E]"
          >
            {metrics.successfulRepairs}
          </div>
        </div>
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#B3B3B3]">Failed Repairs</div>
          <div
            data-testid="hawkeye-metric-failed"
            className="mt-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#EF4444]"
          >
            {metrics.failedRepairs}
          </div>
        </div>
        <div className="surface-inset p-4">
          <div className="text-[12.5px] text-[#B3B3B3]">Last Execution</div>
          <div className="mt-2 font-mono text-[13px] font-medium text-[#F5F5F5] truncate">
            {hawkeyeStatus?.lastExecutionAt
              ? new Date(hawkeyeStatus.lastExecutionAt).toLocaleString()
              : 'No runs yet'}
          </div>
        </div>
      </div>

      {/* Current Activity Footer */}
      <div className="pt-3 border-t border-[#383838] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 text-[13.5px]">
          <Activity className={`w-4 h-4 shrink-0 ${enabled ? 'text-[#F97316]' : 'text-[#F97316]'}`} />
          <span data-testid="hawkeye-current-activity" className="text-[#B3B3B3] truncate">
            {hawkeyeStatus?.currentActivity ?? 'Standing by for incident diagnostics'}
          </span>
        </div>

        <button
          type="button"
          data-testid="hawkeye-expand-activity"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#F97316] hover:text-[#FB923C] shrink-0 whitespace-nowrap"
        >
          <span>{expanded ? 'Hide stage details' : 'View latest stages'}</span>
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {/* Optional Expanded Stages */}
      {expanded && (
        <div data-testid="hawkeye-live-activity-panel" className="pt-4 border-t border-[#383838] space-y-4">
          {currentExec ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {stageRows.map((item) => (
                <div key={item.key} className="surface-inset p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#F5F5F5] truncate">{item.label}</span>
                    <StageIcon status={item.stage.status} />
                  </div>
                  <div className={`text-[12.5px] font-medium ${stageTone(item.stage.status)}`}>
                    {formatStageStateLabel(item.stage.status)}
                  </div>
                  {item.stage.summary && (
                    <p className="text-[12px] text-[#B3B3B3] line-clamp-2" title={item.stage.summary}>
                      {item.stage.summary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="surface-inset p-4 text-[13.5px] text-[#B3B3B3]">
              No HAWKEYE executions recorded yet in this mode.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
