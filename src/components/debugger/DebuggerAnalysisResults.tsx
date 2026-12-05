import React, { useState } from 'react';
import {
  BrainCircuit,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  FileWarning,
  Shield,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { DebuggerSessionRecord } from '../../shared/types';
import { useSentinel } from '../../context/SentinelContext';
import { SeverityLabel } from '../StatusText';

interface DebuggerAnalysisResultsProps {
  session: DebuggerSessionRecord;
}

export const DebuggerAnalysisResults: React.FC<DebuggerAnalysisResultsProps> = ({ session }) => {
  const { navigateToIncident, setActiveNav, showToast } = useSentinel();
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(
    session.errors[0]?.id ?? null
  );
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCopyCode = async () => {
    if (!session.rca.codeOrConfigRecommendation) return;
    try {
      await navigator.clipboard.writeText(session.rca.codeOrConfigRecommendation);
      setCopiedCode(true);
      showToast('success', 'Debugging recommendation copied to clipboard.');
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      showToast('error', 'Unable to copy to clipboard.');
    }
  };

  const primaryIncidentId = session.linkedIncidentIds[0] ?? null;

  return (
    <div className="space-y-6 animate-page-enter" data-testid="debugger-analysis-results">
      {/* Top Summary Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="surface-card p-5">
          <div className="text-[13px] text-[#B3B3B3]">Detected Signatures</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-[#F5F5F5] mt-1">
            {session.errors.length}
          </div>
          <div className="text-[12.5px] text-[#8A8A8A] mt-1">
            {session.platform === 'ANDROID'
              ? `${session.androidSummary?.fatalCrashCount ?? 0} crashes · ${session.androidSummary?.anrCount ?? 0} ANRs · ${session.androidSummary?.oomCount ?? 0} OOM`
              : `${session.webSummary?.totalLinesScanned.toLocaleString() ?? 0} lines scanned`}
          </div>
        </div>

        <div className="surface-card p-5">
          <div className="text-[13px] text-[#B3B3B3]">Severity</div>
          <div className="mt-2">
            <SeverityLabel severity={session.rca.severity} />
          </div>
          <div className="text-[12.5px] text-[#8A8A8A] mt-2 truncate" title={session.rca.affectedComponent}>
            {session.rca.affectedComponent}
          </div>
        </div>

        <div className="surface-card p-5">
          <div className="text-[13px] text-[#B3B3B3]">Analysis Confidence</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-[#F97316] mt-1">
            {session.rca.confidenceScore}%
          </div>
          <div className="text-[12.5px] text-[#8A8A8A] mt-1 truncate">
            Engine: {session.rca.modelUsed}
          </div>
        </div>

        <div className="surface-card p-5">
          <div className="text-[13px] text-[#B3B3B3]">Privacy Redactions</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-[#22C55E] mt-1">
            {session.redactionCount}
          </div>
          <div className="text-[12.5px] text-[#8A8A8A] mt-1 truncate">
            {session.redactedCategories.length > 0
              ? session.redactedCategories.join(', ')
              : 'Sanitized locally'}
          </div>
        </div>
      </div>

      {/* Android Device & Bug Report Metadata Bar */}
      {session.platform === 'ANDROID' && session.androidSummary && (
        <div className="surface-card p-5 grid grid-cols-2 md:grid-cols-4 gap-4 text-[13.5px]">
          <div>
            <div className="text-[12px] text-[#B3B3B3]">Device Model</div>
            <div className="font-medium text-[#F5F5F5] mt-0.5">
              {session.androidSummary.deviceModel || session.androidMetadata?.deviceModel || 'Not detected'}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[#B3B3B3]">Android OS / SDK</div>
            <div className="font-medium text-[#F5F5F5] font-mono tabular-nums mt-0.5">
              {session.androidSummary.androidVersion
                ? `Android ${session.androidSummary.androidVersion}${session.androidSummary.sdkLevel ? ` (SDK ${session.androidSummary.sdkLevel})` : ''}`
                : session.androidMetadata?.androidVersion || 'Not detected'}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[#B3B3B3]">Detected Package</div>
            <div className="font-mono text-[13px] text-[#F97316] mt-0.5 truncate">
              {session.androidMetadata?.packageName ||
                session.androidSummary.detectedPackages[0] ||
                'Multiple / System'}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[#B3B3B3]">Extracted Files</div>
            <div className="font-mono tabular-nums text-[#F5F5F5] mt-0.5">
              {session.androidSummary.extractedFiles.length} diagnostic file(s)
            </div>
          </div>
        </div>
      )}

      {/* AI Root Cause & Debugging Solution */}
      <section className="surface-card p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h3 className="text-[20px] font-semibold text-[#F5F5F5] tracking-tight">
              Root Cause & Debugging Solution
            </h3>
            <p className="text-[14.5px] text-[#D4D4D4] leading-relaxed">
              {session.rca.summary}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-[10px] bg-[#1A1A1A] border border-[#383838] space-y-1.5">
          <div className="text-[12.5px] font-semibold text-[#F97316]">Primary Root Cause</div>
          <p className="text-[14.5px] text-[#F5F5F5] leading-relaxed">
            {session.rca.primaryRootCause}
          </p>
        </div>

        {/* Failure Chain & Step-by-Step Fix */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <h4 className="text-[15.5px] font-semibold text-[#F5F5F5]">Likely Failure Chain</h4>
            <ol className="space-y-2.5">
              {session.rca.likelyFailureChain.map((step, idx) => (
                <li key={idx} className="flex items-start gap-3 text-[14px] text-[#D4D4D4]">
                  <span className="font-mono text-[12px] text-[#B3B3B3] pt-0.5 tabular-nums shrink-0">
                    0{idx + 1}.
                  </span>
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="space-y-3">
            <h4 className="text-[15.5px] font-semibold text-[#F5F5F5]">Recommended Debugging Steps</h4>
            <ol className="space-y-2.5">
              {session.rca.stepByStepFix.map((step, idx) => (
                <li key={idx} className="flex items-start gap-3 text-[14px] text-[#F5F5F5]">
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-1" />
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Code / Config Fix Block */}
        {session.rca.codeOrConfigRecommendation && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F5F5F5]">
                <Terminal className="w-4 h-4 text-[#F97316]" />
                <span>Recommended Code / Configuration Change</span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="btn-secondary-tactile px-3 h-8 rounded-[8px] text-[12.5px] inline-flex items-center gap-1.5"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-[#22C55E]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="p-4 rounded-[10px] bg-[#111111] border border-[#383838] text-[13px] font-mono text-[#F5F5F5] overflow-x-auto leading-relaxed">
              <code>{session.rca.codeOrConfigRecommendation}</code>
            </pre>
          </div>
        )}

        {/* Privacy & Scope Note */}
        <div className="flex items-start gap-2.5 pt-2 border-t border-[#383838] text-[13px] text-[#B3B3B3]">
          <Shield className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
          <span>{session.rca.privacyAndScopeNote}</span>
        </div>

        {/* Connected Cross-Platform Sentinel Handoff Controls */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#383838]">
          {primaryIncidentId && (
            <button
              type="button"
              onClick={() => navigateToIncident('hawkeye', primaryIncidentId)}
              className="btn-primary-tactile px-4 h-10 rounded-[10px] text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Crosshair className="w-4 h-4" />
              <span>Investigate in HAWKEYE</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              primaryIncidentId
                ? navigateToIncident('error-logs', primaryIncidentId)
                : setActiveNav('error-logs')
            }
            className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <FileWarning className="w-4 h-4 text-[#F97316]" />
            <span>View in Error Logs</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('learning-agent')}
            className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <BrainCircuit className="w-4 h-4 text-[#F97316]" />
            <span>Compare in Learning Agent</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('sentinel-ai')}
            className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 text-[#F97316]" />
            <span>Ask Sentinel AI</span>
          </button>
        </div>
      </section>

      {/* Parsed Errors & Stack Traces List */}
      <section className="surface-card p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[19px] font-semibold text-[#F5F5F5]">
              Parsed Diagnostic Errors ({session.errors.length})
            </h3>
            <p className="text-[13.5px] text-[#B3B3B3] mt-0.5">
              Grouped exceptions, crash traces, ANRs, and error lines extracted from your uploaded diagnostics.
            </p>
          </div>
          {session.linkedIncidentIds.length > 0 && (
            <span className="text-[12.5px] font-mono text-[#B3B3B3]">
              Linked: {session.linkedIncidentIds.join(', ')}
            </span>
          )}
        </div>

        {session.errors.length === 0 ? (
          <div className="p-5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] text-[#B3B3B3]">
            No fatal exceptions or critical error lines were found in the uploaded files.
          </div>
        ) : (
          <div className="divide-y divide-[#383838] border-t border-[#383838]">
            {session.errors.map((err) => {
              const isOpen = expandedErrorId === err.id;
              return (
                <div key={err.id} className="py-3.5">
                  <button
                    type="button"
                    onClick={() => setExpandedErrorId(isOpen ? null : err.id)}
                    aria-expanded={isOpen}
                    className="w-full text-left flex items-start justify-between gap-4 group"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2.5 flex-wrap text-[12.5px]">
                        <SeverityLabel severity={err.severity} />
                        <span className="text-[#8A8A8A]">·</span>
                        <span className="text-[#B3B3B3]">{err.category}</span>
                        <span className="text-[#8A8A8A]">·</span>
                        <span className="font-mono text-[#D4D4D4]">{err.exceptionType}</span>
                        <span className="text-[#8A8A8A]">·</span>
                        <span className="font-mono tabular-nums text-[#B3B3B3]">
                          {err.occurrences}x
                        </span>
                      </div>
                      <div className="text-[14.5px] font-medium text-[#F5F5F5] group-hover:text-[#F97316] transition-colors">
                        {err.title}
                      </div>
                      <div className="text-[12.5px] text-[#8A8A8A] font-mono truncate">
                        {err.sourceFile}
                        {err.lineNumber ? `:${err.lineNumber}` : ''}
                        {err.packageName ? ` · ${err.packageName}` : ''}
                      </div>
                    </div>

                    <span className="text-[#B3B3B3] shrink-0 mt-1">
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="mt-3 pl-1 space-y-3">
                      <p className="text-[13.5px] text-[#D4D4D4] leading-relaxed break-words">
                        {err.message}
                      </p>
                      {err.stackTrace && (
                        <pre className="p-3.5 rounded-[10px] bg-[#111111] border border-[#383838] text-[12.5px] font-mono text-[#D4D4D4] overflow-x-auto max-h-64 leading-relaxed">
                          <code>{err.stackTrace}</code>
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
