import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  FileCode2,
  Globe,
  Info,
  Loader2,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useSentinel } from '../../context/SentinelContext';
import { sentinelApi } from '../../lib/api';
import type {
  DebuggerSessionRecord,
  RealTimePredictionSnapshot,
  WebsiteInvestigationReport,
} from '../../shared/types';
import { DebuggerAnalysisResults } from './DebuggerAnalysisResults';
import {
  formatFileSize,
  inferFormatFromFileName,
  type QueuedDiagnosticFile,
  readDiagnosticFilesForUpload,
} from './fileUtils';

interface WebDebuggerWorkspaceProps {
  initialSession: DebuggerSessionRecord | null;
  onBack: () => void;
  onAnalysisComplete: (
    session: DebuggerSessionRecord,
    predictions: RealTimePredictionSnapshot
  ) => void;
}

const ACCEPTED_WEB_EXT = '.log,.txt,.json,.jsonl,.csv,.xml,.zip';

export const WebDebuggerWorkspace: React.FC<WebDebuggerWorkspaceProps> = ({
  initialSession,
  onBack,
  onAnalysisComplete,
}) => {
  const { operatingMode, showToast, bumpRevision } = useSentinel();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [websiteUrl, setWebsiteUrl] = useState(initialSession?.websiteUrl ?? '');
  const [checkingWebsite, setCheckingWebsite] = useState(false);
  const [websiteCheckResult, setWebsiteCheckResult] = useState<WebsiteInvestigationReport | null>(
    initialSession?.websiteReport ?? null
  );

  const [queuedFiles, setQueuedFiles] = useState<QueuedDiagnosticFile[]>([]);
  const [dragActive, setDragActive] = useState(false);

  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pastedLogsDraft, setPastedLogsDraft] = useState('');
  const [savedPastedLogs, setSavedPastedLogs] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<DebuggerSessionRecord | null>(initialSession);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const addFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorBanner(null);
    const incoming: QueuedDiagnosticFile[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      if (queuedFiles.length + incoming.length >= 6) {
        showToast('info', 'Up to 6 diagnostic files can be analyzed at once.');
        break;
      }
      incoming.push({
        id: `${f.name}-${f.size}-${Date.now()}-${i}`,
        file: f,
        name: f.name,
        format: inferFormatFromFileName(f.name),
        sizeBytes: f.size,
        status: 'READY',
      });
    }
    setQueuedFiles((prev) => [...prev, ...incoming]);
  };

  const removeQueuedFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleCheckWebsite = async () => {
    const trimmed = websiteUrl.trim();
    if (!trimmed) {
      setErrorBanner('Enter a valid website URL (e.g., https://example.com) before checking.');
      return;
    }
    setErrorBanner(null);
    setCheckingWebsite(true);
    try {
      const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      setWebsiteUrl(normalizedUrl);
      const res = await sentinelApi.scanWebsiteUrl(normalizedUrl, operatingMode);
      setWebsiteCheckResult(res.report);
      bumpRevision();
      showToast(
        res.report.overallStatus === 'Healthy' ? 'success' : 'info',
        `Website check completed: ${res.report.overallStatus} (HTTP ${res.report.http.statusCode ?? 'N/A'}).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Website URL check failed.';
      setErrorBanner(msg);
      showToast('error', msg);
    } finally {
      setCheckingWebsite(false);
    }
  };

  const runAnalysis = async (overridePasted?: string) => {
    const logsToSend = overridePasted !== undefined ? overridePasted : savedPastedLogs;
    const hasFiles = queuedFiles.length > 0;
    const hasPasted = logsToSend.trim().length > 0;
    const hasUrl = websiteUrl.trim().length > 0;

    if (!hasFiles && !hasPasted && !hasUrl) {
      setErrorBanner('Upload an error log file, paste diagnostic logs, or enter a website URL first.');
      return;
    }

    setErrorBanner(null);
    setAnalyzing(true);
    setAnalysisStep('Reading uploaded diagnostic files and redacting sensitive secrets...');

    try {
      const filePayloads = await readDiagnosticFilesForUpload(queuedFiles);
      setAnalysisStep('Running Web Application Debugger parser, Gemini RCA, and real-time error prediction...');

      const normalizedUrl = hasUrl
        ? /^https?:\/\//i.test(websiteUrl.trim())
          ? websiteUrl.trim()
          : `https://${websiteUrl.trim()}`
        : undefined;

      const result = await sentinelApi.analyzeWebApplication({
        mode: operatingMode,
        websiteUrl: normalizedUrl,
        pastedLogs: hasPasted ? logsToSend : undefined,
        files: filePayloads,
      });

      setQueuedFiles((prev) => prev.map((f) => ({ ...f, status: 'ANALYZED' })));
      setActiveSession(result.session);
      if (result.session.websiteReport) {
        setWebsiteCheckResult(result.session.websiteReport);
      }
      onAnalysisComplete(result.session, result.predictions);
      bumpRevision();
      showToast(
        'success',
        `Web analysis complete — ${result.session.errors.length} error signature(s) synced across SENTINEL.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Web application analysis failed.';
      setErrorBanner(msg);
      showToast('error', msg);
    } finally {
      setAnalyzing(false);
      setAnalysisStep(null);
    }
  };

  const handleAnalyzeFromPasteModal = async () => {
    if (!pastedLogsDraft.trim()) {
      showToast('error', 'Paste at least one error log line or stack trace first.');
      return;
    }
    setSavedPastedLogs(pastedLogsDraft);
    setPasteModalOpen(false);
    await runAnalysis(pastedLogsDraft);
  };

  return (
    <div className="space-y-7 pb-24 animate-page-enter">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#B3B3B3] hover:text-[#F5F5F5] transition-colors mb-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Application Debugger</span>
          </button>
          <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[#F5F5F5]">
            Web Application Debugger
          </h1>
          <p className="text-[14.5px] text-[#B3B3B3]">
            Upload application logs and identify the source of website errors.
          </p>
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="p-4 rounded-[12px] bg-[#241414] border border-[#EF4444]/35 text-[13.5px] text-[#EF4444] flex items-start justify-between gap-3"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss error message"
            className="text-[#EF4444] hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* A. Website URL Input Section */}
      <section className="surface-card p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Website Availability & Probe</h2>
          <p className="text-[13.5px] text-[#B3B3B3]">
            Check public website availability, HTTP status codes, DNS resolution, SSL/TLS certificates, redirect chains, and latency.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Globe className="w-4 h-4 text-[#8A8A8A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="url"
              aria-label="Website URL"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCheckWebsite();
              }}
              placeholder="Enter website URL (https://example.com)"
              className="w-full h-12 pl-10 pr-4 rounded-[11px] bg-[#1A1A1A] border border-[#383838] text-[14.5px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316] focus:ring-2 focus:ring-[#F97316]/15 transition-all"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleCheckWebsite()}
            disabled={checkingWebsite}
            className="btn-secondary-tactile px-5 h-12 rounded-[11px] text-[14px] font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {checkingWebsite ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#F97316]" />
            ) : (
              <Search className="w-4 h-4 text-[#F97316]" />
            )}
            <span>{checkingWebsite ? 'Checking...' : 'Check Website'}</span>
          </button>
        </div>

        <div className="flex items-start gap-2 text-[12.5px] text-[#B3B3B3]">
          <Info className="w-4 h-4 text-[#8A8A8A] shrink-0 mt-0.5" />
          <span>
            Public URL checks analyze external HTTP response, DNS, SSL/TLS, redirects, and latency only. They do not access private server logs or private source code — upload logs below for code-level root cause analysis.
          </span>
        </div>

        {/* Inline Website Probe Summary */}
        {websiteCheckResult && (
          <div className="p-4 rounded-[11px] bg-[#1A1A1A] border border-[#383838] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F5F5F5]">
                {websiteCheckResult.overallStatus === 'Healthy' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-[#F97316]" />
                )}
                <span>{websiteCheckResult.finalUrl}</span>
                <span className="text-[#8A8A8A]">·</span>
                <span
                  className={
                    websiteCheckResult.overallStatus === 'Healthy'
                      ? 'text-[#22C55E]'
                      : 'text-[#F97316]'
                  }
                >
                  {websiteCheckResult.overallStatus}
                </span>
              </div>
              <span className="text-[12.5px] font-mono tabular-nums text-[#B3B3B3]">
                HTTP {websiteCheckResult.http.statusCode ?? 'N/A'} ·{' '}
                {websiteCheckResult.http.responseTimeMs ?? '—'}ms
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12.5px] text-[#B3B3B3]">
              <div>
                DNS:{' '}
                <span className="text-[#F5F5F5]">
                  {websiteCheckResult.dns.status === 'RESOLVED' ? 'Resolved' : websiteCheckResult.dns.status}
                </span>
              </div>
              <div>
                SSL/TLS:{' '}
                <span className="text-[#F5F5F5]">
                  {websiteCheckResult.tls.status === 'VALID' || websiteCheckResult.tls.authorized
                    ? 'Valid'
                    : websiteCheckResult.tls.status === 'NOT_APPLICABLE'
                      ? 'HTTP only'
                      : 'Issue detected'}
                </span>
              </div>
              <div>
                Redirects:{' '}
                <span className="text-[#F5F5F5] font-mono tabular-nums">
                  {websiteCheckResult.http.redirectChain.length}
                </span>
              </div>
              <div>
                Connection:{' '}
                <span className="text-[#F5F5F5]">
                  {websiteCheckResult.http.errorMessage ??
                    (websiteCheckResult.http.reachable ? 'Reachable' : 'Unreachable')}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* B. Diagnostic Upload Panel */}
      <section className="surface-card p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Error Logs & Stack Traces</h2>
          <p className="text-[13.5px] text-[#B3B3B3]">
            Upload diagnostic files or paste console/server output directly. Sensitive secrets and emails are redacted before AI analysis.
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_WEB_EXT}
          aria-label="Upload web application log files"
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <div
          data-drag-active={dragActive}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            addFiles(e.dataTransfer.files);
          }}
          className="upload-dropzone px-6 py-10 text-center flex flex-col items-center justify-center gap-3.5"
        >
          <div className="w-12 h-12 rounded-[12px] bg-[#313131] border border-[#383838] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            <Upload className="w-5 h-5 text-[#F97316]" />
          </div>

          <div className="space-y-1 max-w-lg">
            <p className="text-[16px] font-semibold text-[#F5F5F5]">
              Drag and drop your error log here
            </p>
            <p className="text-[14px] text-[#B3B3B3]">
              Upload application logs, server logs, browser console logs, or stack traces.
            </p>
          </div>

          <p className="text-[12.5px] font-mono text-[#8A8A8A]">
            Supported formats: LOG · TXT · JSON · CSV · XML · ZIP
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px] font-medium inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-[#F97316]" />
              <span>Browse Files</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPastedLogsDraft(savedPastedLogs);
                setPasteModalOpen(true);
              }}
              className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px] font-medium inline-flex items-center gap-2 whitespace-nowrap"
            >
              <ClipboardPaste className="w-4 h-4 text-[#F97316]" />
              <span>Paste Logs</span>
            </button>
          </div>
        </div>

        {/* Selected Files & Pasted Snippet Summary */}
        {(queuedFiles.length > 0 || savedPastedLogs.trim().length > 0) && (
          <div className="space-y-2.5">
            <div className="text-[13px] font-medium text-[#B3B3B3]">Selected Diagnostics</div>
            <div className="divide-y divide-[#383838] rounded-[11px] bg-[#1A1A1A] border border-[#383838]">
              {savedPastedLogs.trim().length > 0 && (
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileCode2 className="w-4 h-4 text-[#F97316] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-[#F5F5F5] truncate">
                        Pasted Console / Server Logs
                      </div>
                      <div className="text-[12.5px] text-[#B3B3B3] font-mono tabular-nums">
                        TEXT · {savedPastedLogs.split(/\r?\n/).length} lines ·{' '}
                        {formatFileSize(new Blob([savedPastedLogs]).size)} · Ready
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSavedPastedLogs('')}
                    aria-label="Remove pasted logs"
                    className="p-2 rounded-[8px] text-[#B3B3B3] hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}

              {queuedFiles.map((item) => (
                <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileCode2 className="w-4 h-4 text-[#F97316] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-[#F5F5F5] truncate">
                        {item.name}
                      </div>
                      <div className="text-[12.5px] text-[#B3B3B3] font-mono tabular-nums">
                        {item.format} · {formatFileSize(item.sizeBytes)} ·{' '}
                        <span
                          className={
                            item.status === 'ANALYZED' ? 'text-[#22C55E]' : 'text-[#D4D4D4]'
                          }
                        >
                          {item.status === 'ANALYZED' ? 'Analyzed' : 'Ready'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeQueuedFile(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="p-2 rounded-[8px] text-[#B3B3B3] hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Analysis Action Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <div className="text-[13px] text-[#B3B3B3]">
            {analysisStep ? (
              <span className="inline-flex items-center gap-2 text-[#F97316]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{analysisStep}</span>
              </span>
            ) : (
              <span>
                Results sync automatically with Dashboard, Error Logs, HAWKEYE, Learning Agent, and Real-Time Predictions.
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void runAnalysis()}
            disabled={analyzing}
            className="btn-primary-tactile px-6 h-11 rounded-[11px] text-[14px] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {analyzing && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{analyzing ? 'Analyzing Errors...' : 'Analyze Application Errors'}</span>
          </button>
        </div>
      </section>

      {/* Analysis Output */}
      {activeSession && (
        <div id="debugger-analysis-results" className="scroll-mt-6">
          <DebuggerAnalysisResults session={activeSession} />
        </div>
      )}

      {/* C. Paste Logs Modal */}
      {pasteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#000000]/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="paste-logs-modal-title"
          onClick={() => setPasteModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl surface-elevated p-6 space-y-5 animate-modal-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="paste-logs-modal-title"
                  className="text-[19px] font-semibold text-[#F5F5F5]"
                >
                  Paste Web Error Logs
                </h2>
                <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                  Paste server error logs, HTTP 5xx outputs, browser console errors, or stack traces.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                aria-label="Close paste logs dialog"
                className="p-2 rounded-[8px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#313131] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              aria-label="Error log input"
              value={pastedLogsDraft}
              onChange={(e) => setPastedLogsDraft(e.target.value)}
              rows={12}
              placeholder={`2026-12-05T10:12:41Z ERROR TypeError: Cannot read properties of undefined (reading 'paymentIntent')\n    at processCheckout (src/api/checkout.ts:142:19)\n    at Layer.handle (node_modules/express/lib/router/layer.js:95:5)`}
              className="w-full p-4 rounded-[11px] bg-[#111111] border border-[#383838] font-mono text-[13px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316] focus:ring-2 focus:ring-[#F97316]/15 leading-relaxed resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setPastedLogsDraft('')}
                className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px]"
              >
                Clear
              </button>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setPasteModalOpen(false)}
                  className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleAnalyzeFromPasteModal()}
                  className="btn-primary-tactile px-5 h-10 rounded-[10px] text-[13.5px]"
                >
                  Analyze Logs
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
