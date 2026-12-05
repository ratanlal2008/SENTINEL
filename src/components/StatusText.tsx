import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Info, ShieldAlert, XCircle } from 'lucide-react';
import type { ConnectionStatus, IncidentStatus, Severity } from '../shared/types';

export const SeverityLabel: React.FC<{ severity: Severity }> = ({ severity }) => {
  const styles: Record<Severity, { color: string; icon: React.ReactNode; label: string }> = {
    CRITICAL: { color: 'text-red-400', icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0" />, label: 'Critical' },
    HIGH: { color: 'text-orange-400', icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />, label: 'High' },
    MEDIUM: { color: 'text-amber-300', icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />, label: 'Medium' },
    LOW: { color: 'text-sky-400', icon: <Info className="w-3.5 h-3.5 shrink-0" />, label: 'Low' },
    INFORMATIONAL: { color: 'text-slate-400', icon: <Info className="w-3.5 h-3.5 shrink-0" />, label: 'Info' },
  };
  const cfg = styles[severity] ?? styles.MEDIUM;
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium whitespace-nowrap ${cfg.color}`}>
      {cfg.icon}
      <span>{cfg.label}</span>
    </span>
  );
};

export const IncidentStatusLabel: React.FC<{ status: IncidentStatus | string }> = ({ status }) => {
  const formatted = status.replace(/_/g, ' ');
  let color = 'text-slate-300';
  let icon: React.ReactNode = <Clock className="w-3.5 h-3.5 shrink-0" />;

  if (status === 'VERIFIED' || status === 'APPLIED') {
    color = 'text-emerald-400';
    icon = <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
  } else if (status === 'ROLLED_BACK' || status === 'TEST_FAILED' || status === 'REPAIR_FAILED') {
    color = 'text-red-400';
    icon = <XCircle className="w-3.5 h-3.5 shrink-0" />;
  } else if (status === 'AWAITING_APPROVAL' || status === 'NEEDS_MORE_INFORMATION') {
    color = 'text-amber-400';
    icon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (status === 'ANALYZING' || status === 'TESTING' || status === 'ROOT_CAUSE_IDENTIFIED' || status === 'FIX_GENERATED') {
    color = 'text-sky-400';
    icon = <Clock className="w-3.5 h-3.5 shrink-0" />;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium whitespace-nowrap ${color}`}>
      {icon}
      <span>{formatted}</span>
    </span>
  );
};

export const ConnectionStatusLabel: React.FC<{ status: ConnectionStatus }> = ({ status }) => {
  const map: Record<ConnectionStatus, { color: string; dot: string; label: string }> = {
    CONNECTED: { color: 'text-emerald-400', dot: 'bg-emerald-400', label: 'CONNECTED' },
    DISCONNECTED: { color: 'text-slate-400', dot: 'bg-slate-500', label: 'DISCONNECTED' },
    CONFIGURATION_REQUIRED: { color: 'text-amber-400', dot: 'bg-amber-400', label: 'CONFIGURATION REQUIRED' },
    ERROR: { color: 'text-red-400', dot: 'bg-red-400', label: 'ERROR' },
  };
  const cfg = map[status];
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium whitespace-nowrap ${cfg.color}`}>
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md bg-[#0F172A] border border-slate-700 rounded-lg p-6 space-y-4">
        <h3 id="confirm-dialog-title" className="text-base font-semibold text-slate-100">
          {title}
        </h3>
        <p className="text-sm text-slate-300 leading-relaxed">{description}</p>
        {requireReason && onReasonChange && (
          <div className="space-y-1.5">
            <label htmlFor="confirm-reason-input" className="block text-xs font-medium text-slate-300">
              Reason (recorded in audit log &amp; fix history)
            </label>
            <input
              id="confirm-reason-input"
              type="text"
              value={reasonValue}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="e.g., Elevated latency observed after staging deploy"
              className="w-full px-3 py-2 text-sm bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>
        )}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirmDisabled}
            className={`px-4 py-2 text-sm font-medium text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-50 ${
              variant === 'danger' ? 'bg-red-600 hover:bg-red-500' : 'bg-sky-600 hover:bg-sky-500'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
