import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Info,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { ConnectionStatus, IncidentStatus, Severity } from '../shared/types';
import { SEMANTIC_STATUS_SPECS, type SemanticStatusKey } from '../theme/sentinelTheme';

export const SemanticStatusBadge: React.FC<{
  status: SemanticStatusKey;
  label?: string;
  compact?: boolean;
}> = ({ status, label, compact = false }) => {
  const spec = SEMANTIC_STATUS_SPECS[status] ?? SEMANTIC_STATUS_SPECS.unknown;
  const displayLabel = label ?? spec.label;

  const icon =
    status === 'operational' || status === 'success' ? (
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    ) : status === 'warning' ? (
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    ) : status === 'critical' ? (
      <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    ) : status === 'information' ? (
      <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    ) : (
      <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    );

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
        compact ? 'text-[12.5px]' : 'text-[13px]'
      } ${spec.textClass}`}
    >
      {icon}
      <span>{displayLabel}</span>
    </span>
  );
};

export const SeverityLabel: React.FC<{ severity: Severity }> = ({ severity }) => {
  const styles: Record<Severity, { color: string; icon: React.ReactNode; label: string }> = {
    CRITICAL: {
      color: 'text-[#EF4444]',
      icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Critical',
    },
    HIGH: {
      color: 'text-[#F97316]',
      icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'High Warning',
    },
    MEDIUM: {
      color: 'text-[#F97316]',
      icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Warning',
    },
    LOW: {
      color: 'text-[#3B82F6]',
      icon: <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Low Info',
    },
    INFORMATIONAL: {
      color: 'text-[#3B82F6]',
      icon: <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Information',
    },
  };
  const cfg = styles[severity] ?? styles.MEDIUM;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap ${cfg.color}`}>
      {cfg.icon}
      <span>{cfg.label}</span>
    </span>
  );
};

function formatIncidentStatus(status: string): string {
  const map: Record<string, string> = {
    OPEN: 'Open',
    ANALYZING: 'Analyzing',
    ROOT_CAUSE_IDENTIFIED: 'Root Cause Found',
    FIX_GENERATED: 'Fix Generated',
    TESTING: 'Testing',
    TEST_FAILED: 'Test Failed',
    AWAITING_APPROVAL: 'Warning · Approval',
    APPLIED: 'Applied',
    VERIFIED: 'Success · Verified',
    ROLLED_BACK: 'Rolled Back',
    REPAIR_FAILED: 'Critical · Failed',
    NEEDS_MORE_INFORMATION: 'Warning · Needs Info',
    DETECTED: 'Detected',
  };
  return map[status] ?? status.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export const IncidentStatusLabel: React.FC<{ status: IncidentStatus | string }> = ({ status }) => {
  const formatted = formatIncidentStatus(status);
  let color = 'text-[#9CA3AF]';
  let icon: React.ReactNode = <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;

  if (status === 'VERIFIED' || status === 'APPLIED') {
    color = 'text-[#22C55E]';
    icon = <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  } else if (status === 'ROLLED_BACK' || status === 'TEST_FAILED' || status === 'REPAIR_FAILED') {
    color = 'text-[#EF4444]';
    icon = <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  } else if (status === 'AWAITING_APPROVAL' || status === 'NEEDS_MORE_INFORMATION' || status === 'OPEN') {
    color = 'text-[#F97316]';
    icon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  } else if (
    status === 'ANALYZING' ||
    status === 'TESTING' ||
    status === 'ROOT_CAUSE_IDENTIFIED' ||
    status === 'FIX_GENERATED' ||
    status === 'DETECTED'
  ) {
    color = 'text-[#3B82F6]';
    icon = <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap ${color}`}>
      {icon}
      <span>{formatted}</span>
    </span>
  );
};

export const ConnectionStatusLabel: React.FC<{ status: ConnectionStatus }> = ({ status }) => {
  const map: Record<
    ConnectionStatus,
    { color: string; dot: string; icon: React.ReactNode; label: string }
  > = {
    CONNECTED: {
      color: 'text-[#22C55E]',
      dot: 'bg-[#22C55E]',
      icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Operational',
    },
    DISCONNECTED: {
      color: 'text-[#9CA3AF]',
      dot: 'bg-[#9CA3AF]',
      icon: <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'No Data · Disconnected',
    },
    CONFIGURATION_REQUIRED: {
      color: 'text-[#F97316]',
      dot: 'bg-[#F97316]',
      icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Warning · Setup Required',
    },
    ERROR: {
      color: 'text-[#EF4444]',
      dot: 'bg-[#EF4444]',
      icon: <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      label: 'Critical · Connection Failed',
    },
  };
  const cfg = map[status] ?? map.DISCONNECTED;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap ${cfg.color}`}>
      {cfg.icon}
      <span>{cfg.label}</span>
    </span>
  );
};

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  requireReason?: boolean;
  reasonValue?: string;
  onReasonChange?: (val: string) => void;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  variant = 'primary',
  requireReason = false,
  reasonValue = '',
  onReasonChange,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;
  const confirmDisabled = busy || (requireReason && reasonValue.trim().length < 3);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md surface-elevated p-6 space-y-5 animate-modal-enter">
        <div className="space-y-2">
          <h3 id="confirm-dialog-title" className="text-[17px] font-semibold text-[#F5F5F5]">
            {title}
          </h3>
          <p className="text-[14px] text-[#B3B3B3] leading-relaxed">{description}</p>
        </div>
        {requireReason && onReasonChange && (
          <div className="space-y-2">
            <label htmlFor="confirm-reason-input" className="block text-[13px] font-medium text-[#F5F5F5]">
              Reason (recorded in audit log &amp; fix history)
            </label>
            <input
              id="confirm-reason-input"
              type="text"
              value={reasonValue}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="e.g., Elevated latency observed after staging deploy"
              className="w-full px-3.5 py-2.5 text-[14px] bg-[#1A1A1A] border border-[#383838] rounded-[10px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </div>
        )}
        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="btn-secondary-tactile px-4 h-10 text-[13.5px] font-medium rounded-[10px] whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirmDisabled}
            className={`px-4 h-10 text-[13.5px] font-semibold rounded-[10px] transition-colors whitespace-nowrap disabled:opacity-45 ${
              variant === 'danger'
                ? 'bg-[#EF4444] hover:bg-[#DC2626] text-[#F5F5F5]'
                : 'btn-primary-tactile'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
