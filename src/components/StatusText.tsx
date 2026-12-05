import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Info, ShieldAlert, XCircle } from 'lucide-react';
import type { ConnectionStatus, IncidentStatus, Severity } from '../shared/types';

export const SeverityLabel: React.FC<{ severity: Severity }> = ({ severity }) => {
  const styles: Record<Severity, { color: string; icon: React.ReactNode; label: string }> = {
    CRITICAL: { color: 'text-red-400', icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0" />, label: 'Critical' },
    HIGH: { color: 'text-orange-400', icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />, label: 'High' },
    MEDIUM: { color: 'text-amber-300', icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />, label: 'Medium' },
    LOW: { color: 'text-[#16B9F4]', icon: <Info className="w-3.5 h-3.5 shrink-0" />, label: 'Low' },
    INFORMATIONAL: { color: 'text-slate-400', icon: <Info className="w-3.5 h-3.5 shrink-0" />, label: 'Info' },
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
    AWAITING_APPROVAL: 'Approval Required',
    APPLIED: 'Applied',
    VERIFIED: 'Verified',
    ROLLED_BACK: 'Rolled Back',
    REPAIR_FAILED: 'Failed',
    NEEDS_MORE_INFORMATION: 'Needs Info',
    DETECTED: 'Detected',
  };
  return map[status] ?? status.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export const IncidentStatusLabel: React.FC<{ status: IncidentStatus | string }> = ({ status }) => {
  const formatted = formatIncidentStatus(status);
  let color = 'text-slate-300';
  let icon: React.ReactNode = <Clock className="w-3.5 h-3.5 shrink-0" />;

  if (status === 'VERIFIED' || status === 'APPLIED') {
    color = 'text-emerald-400';
    icon = <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
  } else if (status === 'ROLLED_BACK' || status === 'TEST_FAILED' || status === 'REPAIR_FAILED') {
    color = 'text-red-400';
    icon = <XCircle className="w-3.5 h-3.5 shrink-0" />;
  } else if (status === 'AWAITING_APPROVAL' || status === 'NEEDS_MORE_INFORMATION') {
    color = 'text-amber-300';
    icon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (
    status === 'ANALYZING' ||
    status === 'TESTING' ||
    status === 'ROOT_CAUSE_IDENTIFIED' ||
    status === 'FIX_GENERATED'
  ) {
    color = 'text-[#16B9F4]';
    icon = <Clock className="w-3.5 h-3.5 shrink-0" />;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap ${color}`}>
      {icon}
      <span>{formatted}</span>
    </span>
  );
};

export const ConnectionStatusLabel: React.FC<{ status: ConnectionStatus }> = ({ status }) => {
  const map: Record<ConnectionStatus, { color: string; dot: string; label: string }> = {
    CONNECTED: { color: 'text-emerald-400', dot: 'bg-emerald-400', label: 'Connected' },
    DISCONNECTED: { color: 'text-slate-400', dot: 'bg-slate-500', label: 'Disconnected' },
    CONFIGURATION_REQUIRED: { color: 'text-amber-300', dot: 'bg-amber-400', label: 'Configuration Required' },
    ERROR: { color: 'text-red-400', dot: 'bg-red-400', label: 'Connection Failed' },
  };
  const cfg = map[status];
  return (
    <span className={`inline-flex items-center gap-2 text-[13px] font-medium whitespace-nowrap ${cfg.color}`}>
      <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${cfg.dot}`} />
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#040710]/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md surface-elevated p-6 space-y-5 animate-modal-enter">
        <div className="space-y-2">
          <h3 id="confirm-dialog-title" className="text-[17px] font-semibold text-[#F1F5FA]">
            {title}
          </h3>
          <p className="text-[14px] text-[#94A3B8] leading-relaxed">{description}</p>
        </div>
        {requireReason && onReasonChange && (
          <div className="space-y-2">
            <label htmlFor="confirm-reason-input" className="block text-[13px] font-medium text-slate-300">
              Reason (recorded in audit log &amp; fix history)
            </label>
            <input
              id="confirm-reason-input"
              type="text"
              value={reasonValue}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="e.g., Elevated latency observed after staging deploy"
              className="w-full px-3.5 py-2.5 text-[14px] bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] placeholder:text-slate-500 focus:outline-none focus:border-[#16B9F4]"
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
                ? 'bg-red-500 hover:bg-red-400 text-slate-950'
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
