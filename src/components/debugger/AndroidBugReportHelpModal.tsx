import React, { useEffect } from 'react';
import { Info, Smartphone, X } from 'lucide-react';

interface AndroidBugReportHelpModalProps {
  open: boolean;
  onClose: () => void;
}

const BUG_REPORT_STEPS = [
  'Open Settings on your Android phone.',
  'Go to About Phone.',
  'Tap Build Number or Version Number 7 times to enable Developer Options.',
  'Open Developer Options.',
  'Select Bug Report or Take Bug Report.',
  'Choose Interactive Report or Full Report and wait until generation completes.',
  'Locate the generated bug report file and upload it here.',
];

export const AndroidBugReportHelpModal: React.FC<AndroidBugReportHelpModalProps> = ({
  open,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#000000]/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="android-help-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl surface-elevated p-5 sm:p-6 space-y-4 animate-modal-enter max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-[10px] bg-[#F97316]/12 border border-[#F97316]/25 flex items-center justify-center shrink-0 mt-0.5">
              <Smartphone className="w-5 h-5 text-[#F97316]" />
            </div>
            <div>
              <h2
                id="android-help-modal-title"
                className="text-[19px] font-semibold text-[#F5F5F5] tracking-tight"
              >
                How to generate an Android bug report
              </h2>
              <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                Follow these steps on your Android device right after reproducing the application crash or freeze.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Android bug report instructions"
            className="p-2 rounded-[8px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#313131] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Numbered Steps */}
        <ol className="space-y-2">
          {BUG_REPORT_STEPS.map((step, idx) => (
            <li
              key={step}
              className="flex items-start gap-3 px-3.5 py-2.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838]"
            >
              <span className="w-6 h-6 rounded-full bg-[#313131] border border-[#383838] text-[#F97316] text-[12.5px] font-semibold font-mono tabular-nums flex items-center justify-center shrink-0 mt-0.5">
                {idx + 1}
              </span>
              <span className="text-[13.5px] text-[#F5F5F5] leading-snug">{step}</span>
            </li>
          ))}
        </ol>

        {/* Manufacturer & OPPO Note */}
        <div className="p-3.5 rounded-[10px] bg-[#292929] border border-[#383838] space-y-1.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F5F5F5]">
            <Info className="w-4 h-4 text-[#F97316] shrink-0" />
            <span>Device menu locations vary by manufacturer</span>
          </div>
          <p className="text-[13px] text-[#B3B3B3] leading-relaxed">
            Menu names may vary slightly depending on your Android version and phone manufacturer.
            For example, on <strong className="text-[#F5F5F5] font-medium">OPPO devices</strong>, go
            to{' '}
            <span className="font-mono text-[12.5px] text-[#F97316]">
              Settings → Additional Settings → Developer Options
            </span>
            .
          </p>
        </div>

        {/* Footer Action */}
        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="btn-primary-tactile px-5 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
