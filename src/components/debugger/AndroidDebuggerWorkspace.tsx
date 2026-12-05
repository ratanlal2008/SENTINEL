import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  FileArchive,
  Loader2,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useSentinel } from '../../context/SentinelContext';
import { sentinelApi } from '../../lib/api';
import type {
  AndroidAppMetadata,
  DebuggerSessionRecord,
  RealTimePredictionSnapshot,
} from '../../shared/types';
import { AndroidBugReportHelpModal } from './AndroidBugReportHelpModal';
import { DebuggerAnalysisResults } from './DebuggerAnalysisResults';
import {
  formatFileSize,
  inferFormatFromFileName,
  type QueuedDiagnosticFile,
  readDiagnosticFilesForUpload,
} from './fileUtils';

interface AndroidDebuggerWorkspaceProps {
  initialSession: DebuggerSessionRecord | null;
  onBack: () => void;
  onAnalysisComplete: (
    session: DebuggerSessionRecord,
    predictions: RealTimePredictionSnapshot
  ) => void;
}

const ACCEPTED_ANDROID_EXT = '.zip,.txt,.log,.json,.trace,.out,.err';

export const AndroidDebuggerWorkspace: React.FC<AndroidDebuggerWorkspaceProps> = ({
  initialSession,
  onBack,
  onAnalysisComplete,
}) => {
  const { operatingMode, showToast, bumpRevision } = useSentinel();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [metadata, setMetadata] = useState<AndroidAppMetadata>({
    appName: initialSession?.androidMetadata?.appName ?? '',
    packageName: initialSession?.androidMetadata?.packageName ?? '',
    deviceModel: initialSession?.androidMetadata?.deviceModel ?? '',
    androidVersion: initialSession?.androidMetadata?.androidVersion ?? '',
    approxErrorTime: initialSession?.androidMetadata?.approxErrorTime ?? '',
    issueDescription: initialSession?.androidMetadata?.issueDescription ?? '',
  });

  const [queuedFiles, setQueuedFiles] = useState<QueuedDiagnosticFile[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);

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
        showToast('info', 'Up to 6 Android diagnostic files can be uploaded per analysis.');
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

  const removeFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleAnalyzeBugReport = async () => {
    if (queuedFiles.length === 0) {
      setErrorBanner('Upload an Android bug report ZIP, TXT, Logcat LOG, ANR trace, or JSON diagnostic file first.');
      return;
    }

    setErrorBanner(null);
    setAnalyzing(true);
    setAnalysisStep('Reading Android bug report archive and protecting sensitive device identifiers...');

    try {
      const filePayloads = await readDiagnosticFilesForUpload(queuedFiles);
      setAnalysisStep(
        'Extracting Logcat, FATAL exceptions, ANRs, OOM events, and running AI root cause analysis...'
      );

      const cleanedMetadata: AndroidAppMetadata = {};
      if (metadata.appName?.trim()) cleanedMetadata.appName = metadata.appName.trim();
      if (metadata.packageName?.trim()) cleanedMetadata.packageName = metadata.packageName.trim();
      if (metadata.deviceModel?.trim()) cleanedMetadata.deviceModel = metadata.deviceModel.trim();
      if (metadata.androidVersion?.trim()) cleanedMetadata.androidVersion = metadata.androidVersion.trim();
      if (metadata.approxErrorTime?.trim()) cleanedMetadata.approxErrorTime = metadata.approxErrorTime.trim();
      if (metadata.issueDescription?.trim()) cleanedMetadata.issueDescription = metadata.issueDescription.trim();

      const result = await sentinelApi.analyzeAndroidBugReport({
        mode: operatingMode,
        metadata: Object.keys(cleanedMetadata).length > 0 ? cleanedMetadata : undefined,
        files: filePayloads,
      });

      setQueuedFiles((prev) => prev.map((f) => ({ ...f, status: 'ANALYZED' })));
      setActiveSession(result.session);
      onAnalysisComplete(result.session, result.predictions);
      bumpRevision();
      showToast(
        'success',
        `Android bug report analyzed — ${result.session.errors.length} diagnostic signature(s) synced across SENTINEL.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Android bug report analysis failed.';
      setErrorBanner(msg);
      showToast('error', msg);
    } finally {
      setAnalyzing(false);
      setAnalysisStep(null);
    }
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
            Android Application Debugger
          </h1>
          <p className="text-[14.5px] text-[#B3B3B3]">
            Analyze Android bug reports, application crashes, ANRs, and system diagnostic logs.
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

      {/* B. Android Bug Report Upload Section (Primary Focus) + Help Card */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <section className="xl:col-span-2 surface-card p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Upload Android Bug Report</h2>
            <p className="text-[13.5px] text-[#B3B3B3]">
              Upload the bug report generated through Android Developer Options.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_ANDROID_EXT}
            aria-label="Upload Android bug report files"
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
                Drag and drop Android bug report here
              </p>
              <p className="text-[14px] text-[#B3B3B3]">
                Upload ZIP archives or extracted diagnostic files from your Android phone.
              </p>
            </div>

            <p className="text-[12.5px] font-mono text-[#8A8A8A]">
              Supported: Bug Report ZIP · TXT · Logcat LOG · Crash Logs · ANR Traces · JSON
            </p>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-secondary-tactile px-5 h-10 rounded-[10px] text-[13.5px] font-medium inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Upload className="w-4 h-4 text-[#F97316]" />
                <span>Browse Files</span>
              </button>
            </div>
          </div>

          {/* Selected Bug Report Files */}
          {queuedFiles.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[13px] font-medium text-[#B3B3B3]">Uploaded Diagnostic Files</div>
              <div className="divide-y divide-[#383838] rounded-[11px] bg-[#1A1A1A] border border-[#383838]">
                {queuedFiles.map((item) => (
                  <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileArchive className="w-4 h-4 text-[#F97316] shrink-0" />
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
                      onClick={() => removeFile(item.id)}
                      className="btn-secondary-tactile px-3 h-8 rounded-[8px] text-[12.5px] text-[#EF4444] hover:text-[#EF4444] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove Upload</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Privacy Notice */}
          <div className="p-4 rounded-[10px] bg-[#1A1A1A] border border-[#383838] flex items-start gap-3">
            <Shield className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
            <p className="text-[13px] text-[#B3B3B3] leading-relaxed">
              Diagnostic reports may contain device and application information. Sensitive information should be protected before AI analysis. SENTINEL automatically redacts emails, authentication tokens, device IDs (IMEI/serials), and IP addresses before invoking AI root cause analysis.
            </p>
          </div>

          {/* Primary Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <div className="text-[13px] text-[#B3B3B3]">
              {analysisStep ? (
                <span className="inline-flex items-center gap-2 text-[#F97316]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{analysisStep}</span>
                </span>
              ) : (
                <span>Safely extracts ZIP bug reports, detects crashes & ANRs, and updates real-time predictions.</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleAnalyzeBugReport()}
              disabled={analyzing}
              className="btn-primary-tactile px-6 h-11 rounded-[11px] text-[14px] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {analyzing && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{analyzing ? 'Analyzing Bug Report...' : 'Analyze Bug Report'}</span>
            </button>
          </div>
        </section>

        {/* C. Help Card */}
        <aside className="surface-card p-6 space-y-4">
          <div className="w-10 h-10 rounded-[10px] bg-[#F97316]/12 border border-[#F97316]/25 flex items-center justify-center">
            <BookOpen className="w-5 h-5 text-[#F97316]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[17px] font-semibold text-[#F5F5F5]">
              How to generate an Android bug report
            </h2>
            <p className="text-[13.5px] text-[#B3B3B3] leading-relaxed">
              Need to capture a bug report from a Google Play Store app on your Android phone? Follow our step-by-step Developer Options guide.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setHelpModalOpen(true)}
            className="btn-secondary-tactile w-full h-10 rounded-[10px] text-[13.5px] font-medium"
          >
            View Instructions
          </button>
        </aside>
      </div>

      {/* A. Optional Application Info Section (Compact & Non-Blocking) */}
      <section className="surface-card p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Application Context</h2>
            <p className="text-[13.5px] text-[#B3B3B3] mt-0.5">
              Optional details to prioritize your target app inside full Android device bug reports.
            </p>
          </div>
          <span className="text-[12.5px] text-[#8A8A8A]">All fields optional</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium text-[#D4D4D4]">Application Name</span>
            <input
              type="text"
              value={metadata.appName ?? ''}
              onChange={(e) => setMetadata((m) => ({ ...m, appName: e.target.value }))}
              placeholder="e.g., ShopMobile"
              className="w-full h-11 px-3.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium text-[#D4D4D4]">Package Name</span>
            <input
              type="text"
              value={metadata.packageName ?? ''}
              onChange={(e) => setMetadata((m) => ({ ...m, packageName: e.target.value }))}
              placeholder="e.g., com.company.app"
              className="w-full h-11 px-3.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] font-mono text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium text-[#D4D4D4]">Android Device Model</span>
            <input
              type="text"
              value={metadata.deviceModel ?? ''}
              onChange={(e) => setMetadata((m) => ({ ...m, deviceModel: e.target.value }))}
              placeholder="e.g., Pixel 8, OPPO CPH2449"
              className="w-full h-11 px-3.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium text-[#D4D4D4]">Android Version</span>
            <input
              type="text"
              value={metadata.androidVersion ?? ''}
              onChange={(e) => setMetadata((m) => ({ ...m, androidVersion: e.target.value }))}
              placeholder="e.g., Android 14"
              className="w-full h-11 px-3.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium text-[#D4D4D4]">Approximate Error Time</span>
            <input
              type="text"
              value={metadata.approxErrorTime ?? ''}
              onChange={(e) => setMetadata((m) => ({ ...m, approxErrorTime: e.target.value }))}
              placeholder="e.g., Today 14:20 IST"
              className="w-full h-11 px-3.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </label>

          <label className="block space-y-1.5 md:col-span-2 lg:col-span-1">
            <span className="text-[13px] font-medium text-[#D4D4D4]">Description of the Issue</span>
            <input
              type="text"
              value={metadata.issueDescription ?? ''}
              onChange={(e) => setMetadata((m) => ({ ...m, issueDescription: e.target.value }))}
              placeholder="e.g., Freezes and crashes on checkout screen"
              className="w-full h-11 px-3.5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[14px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </label>
        </div>
      </section>

      {/* Analysis Output */}
      {activeSession && (
        <div id="debugger-analysis-results" className="scroll-mt-6">
          <DebuggerAnalysisResults session={activeSession} />
        </div>
      )}

      {/* Instructions Modal */}
      <AndroidBugReportHelpModal open={helpModalOpen} onClose={() => setHelpModalOpen(false)} />
    </div>
  );
};
