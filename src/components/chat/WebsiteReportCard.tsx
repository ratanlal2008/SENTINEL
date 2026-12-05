import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { WebsiteHealthStatusLabel, WebsiteInvestigationReport } from '../../shared/types';

interface WebsiteReportCardProps {
  report: WebsiteInvestigationReport;
  onOpenAutoRepair?: () => void;
  onOpenFixHistory?: () => void;
  onInspectIncident?: (incidentId: string) => void;
  compact?: boolean;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getWebsiteStatusStyle(status: WebsiteHealthStatusLabel): {
  text: string;
  border: string;
  bg: string;
} {
  switch (status) {
    case 'Healthy':
    case 'Repaired':
      return {
        text: 'text-emerald-300',
        border: 'border-emerald-500/35',
        bg: 'bg-emerald-950/40',
      };
    case 'Degraded':
    case 'Malware Suspected':
    case 'Spam Suspected':
    case 'Verification Pending':
      return {
        text: 'text-amber-300',
        border: 'border-amber-500/35',
        bg: 'bg-amber-950/35',
      };
    case 'Repair Running':
      return {
        text: 'text-sky-300',
        border: 'border-sky-500/35',
        bg: 'bg-sky-950/40',
      };
    default:
      return {
        text: 'text-red-300',
        border: 'border-red-500/40',
        bg: 'bg-red-950/40',
      };
  }
}

export const WebsiteReportCard: React.FC<WebsiteReportCardProps> = ({
  report,
  onOpenAutoRepair,
  onOpenFixHistory,
  onInspectIncident,
  compact = false,
}) => {
  const [detailsExpanded, setDetailsExpanded] = useState(!compact);
  const statusStyle = getWebsiteStatusStyle(report.overallStatus);
  const safeHref = isSafeExternalUrl(report.websiteUrl) ? report.websiteUrl : null;

  return (
    <div
      data-testid="website-investigation-report"
      data-scan-id={report.scanId}
      className="mt-2.5 mb-2.5 rounded-lg border border-slate-700/90 bg-[#090F1D] overflow-hidden text-xs"
    >
      {/* Top Status Banner */}
      <div className="px-3.5 py-2.5 bg-[#0D1628] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {safeHref ? (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono font-semibold text-sky-300 hover:underline truncate max-w-[260px] sm:max-w-[380px] inline-flex items-center gap-1"
                >
                  <span className="truncate">{report.websiteUrl}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              ) : (
                <span className="font-mono font-semibold text-slate-200 truncate">{report.websiteUrl}</span>
              )}
              <span className="font-mono text-[10px] text-slate-500">{report.scanId}</span>
            </div>
            <div className="text-[11px] text-slate-400 font-mono mt-0.5">
              Scanned {new Date(report.completedAt).toLocaleString()} · {report.durationMs}ms
              {report.incidentId ? ` · Incident ${report.incidentId}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <span
            className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold border ${statusStyle.bg} ${statusStyle.border} ${statusStyle.text}`}
          >
            {report.overallStatus}
          </span>
          <span
            className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
              report.ownershipStatus === 'VERIFIED'
                ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-300'
                : 'bg-slate-800/80 border-slate-700 text-slate-300'
            }`}
          >
            {report.ownershipStatus === 'VERIFIED'
              ? report.autoRepairPolicyActive
                ? 'VERIFIED · AUTO-REPAIR ON'
                : 'VERIFIED · AUTO-REPAIR OFF'
              : 'UNVERIFIED · EXTERNAL SCAN'}
          </span>
        </div>
      </div>

      {/* Key Connectivity Telemetry Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-3 border-b border-slate-800/80">
        <div className="p-2 rounded bg-[#0F172A] border border-slate-800">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">DNS Resolution</div>
          <div
            className={`font-mono font-semibold mt-0.5 ${
              report.dns.status === 'RESOLVED' ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {report.dns.status}
          </div>
          <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
            {report.dns.ipv4[0] || report.dns.ipv6[0] || report.dns.error || 'No record'} ({report.dns.resolutionTimeMs}ms)
          </div>
        </div>

        <div className="p-2 rounded bg-[#0F172A] border border-slate-800">
          <div className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
            <Lock className="w-3 h-3 text-slate-400" />
            <span>SSL / TLS</span>
          </div>
          <div
            className={`font-mono font-semibold mt-0.5 ${
              report.tls.status === 'VALID'
                ? 'text-emerald-400'
                : report.tls.status === 'EXPIRING_SOON' || report.tls.status === 'NOT_APPLICABLE'
                  ? 'text-amber-300'
                  : 'text-red-400'
            }`}
          >
            {report.tls.status}
          </div>
          <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
            {report.tls.daysRemaining !== null
              ? `${report.tls.daysRemaining}d left · ${report.tls.protocol || 'TLS'}`
              : report.tls.error || 'HTTP (no TLS)'}
          </div>
        </div>

        <div className="p-2 rounded bg-[#0F172A] border border-slate-800">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">HTTP Response</div>
          <div
            className={`font-mono font-semibold mt-0.5 ${
              report.http.statusCode && report.http.statusCode < 400
                ? 'text-emerald-400'
                : report.http.statusCode && report.http.statusCode < 500
                  ? 'text-amber-300'
                  : 'text-red-400'
            }`}
          >
            {report.http.statusCode ? `HTTP ${report.http.statusCode}` : report.http.errorCode || 'UNREACHABLE'}
          </div>
          <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
            {report.http.responseTimeMs}ms · {report.http.redirectChain.length} redirect(s)
          </div>
        </div>

        <div className="p-2 rounded bg-[#0F172A] border border-slate-800">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Security Headers</div>
          <div className="font-mono font-semibold text-slate-200 mt-0.5">
            {report.securityHeaders.present.length} present · {report.securityHeaders.missing.length} missing
          </div>
          <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
            {report.securityHeaders.serverHeader ? `Server: ${report.securityHeaders.serverHeader}` : 'Passive header check'}
          </div>
        </div>
      </div>

      {/* Three Domain Detection Summary Cards: Crash, Malware (Detection-Only), Spam (Detection-Only) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 p-3 border-b border-slate-800/80">
        {/* Crash Detection */}
        <div className="p-2.5 rounded bg-[#0F172A] border border-slate-800 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-sky-400" />
              Crash Detection
            </span>
            <span
              className={`font-mono text-[10px] font-semibold ${
                report.crashReport.isCrashDetected
                  ? 'text-red-400'
                  : report.crashReport.isDegraded
                    ? 'text-amber-300'
                    : 'text-emerald-400'
              }`}
            >
              {report.crashReport.classification}
            </span>
          </div>
          <p className="text-[11px] text-slate-300 leading-relaxed">{report.crashReport.summary}</p>
        </div>

        {/* Malware Detection (Strictly Detection-Only) */}
        <div className="p-2.5 rounded bg-[#0F172A] border border-slate-800 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              Malware Detection
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300">
              DETECTION-ONLY
            </span>
          </div>
          <div
            className={`font-mono text-[11px] font-semibold ${
              report.malwareReport.status === 'Healthy'
                ? 'text-emerald-400'
                : report.malwareReport.status === 'Malware Suspected'
                  ? 'text-amber-300'
                  : 'text-red-400'
            }`}
          >
            {report.malwareReport.status} ({report.malwareReport.findings.length} finding
            {report.malwareReport.findings.length === 1 ? '' : 's'})
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">{report.malwareReport.summary}</p>
          <div className="text-[10px] font-mono text-slate-500 pt-0.5">
            Auto-Repair: BLOCKED BY POLICY (Manual remediation only)
          </div>
        </div>

        {/* Spam Detection (Strictly Detection-Only) */}
        <div className="p-2.5 rounded bg-[#0F172A] border border-slate-800 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              Spam Detection
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300">
              DETECTION-ONLY
            </span>
          </div>
          <div
            className={`font-mono text-[11px] font-semibold ${
              report.spamReport.status === 'Healthy'
                ? 'text-emerald-400'
                : report.spamReport.status === 'Spam Suspected'
                  ? 'text-amber-300'
                  : 'text-red-400'
            }`}
          >
            {report.spamReport.status} ({report.spamReport.findings.length} finding
            {report.spamReport.findings.length === 1 ? '' : 's'})
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">{report.spamReport.summary}</p>
          <div className="text-[10px] font-mono text-slate-500 pt-0.5">
            Auto-Repair: BLOCKED BY POLICY (Content never auto-edited)
          </div>
        </div>
      </div>

      {/* Expand/Collapse Deep Diagnostics Toggle */}
      <button
        type="button"
        onClick={() => setDetailsExpanded((v) => !v)}
        className="w-full px-3.5 py-2 bg-[#0B1222] hover:bg-slate-800/60 border-b border-slate-800/80 flex items-center justify-between text-[11px] font-medium text-sky-300 transition-colors"
      >
        <span>
          {detailsExpanded
            ? 'Hide Root Cause, Security Intelligence Providers, Auto-Repair & Data Sources'
            : 'Show Root Cause, Threat Intelligence, Auto-Repair & Data Sources'}
        </span>
        {detailsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {detailsExpanded && (
        <div className="p-3.5 space-y-3 bg-[#090F1D]">
          {/* Root Cause Analysis */}
          <div className="p-3 rounded bg-[#0F172A] border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-100">Root Cause Analysis</span>
              <span className="font-mono text-[10px] text-sky-300">
                Confidence: {report.rootCauseReport.confidenceLevel}% · {report.rootCauseReport.errorCategory}
              </span>
            </div>
            <p className="text-slate-200 leading-relaxed">{report.rootCauseReport.mostLikelyRootCause}</p>
            {report.rootCauseReport.supportingEvidence.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-300">
                {report.rootCauseReport.supportingEvidence.map((ev, i) => (
                  <li key={i}>{ev}</li>
                ))}
              </ul>
            )}
            <div className="text-[11px] text-slate-300 pt-1">
              <strong className="text-slate-400">Recommended Solution: </strong>
              {report.rootCauseReport.recommendedSolution}
            </div>
            {report.rootCauseReport.missingInformation.length > 0 && (
              <div className="text-[11px] text-amber-300/90">
                <strong>Missing Telemetry: </strong>
                {report.rootCauseReport.missingInformation.join(' | ')}
              </div>
            )}
          </div>

          {/* Threat Intelligence Provider Statuses & Findings */}
          <div className="p-3 rounded bg-[#0F172A] border border-slate-800 space-y-2">
            <div className="font-semibold text-slate-100">Security Intelligence Providers</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {report.malwareReport.providerStatuses.map((p) => (
                <div key={p.provider} className="p-2 rounded bg-[#090F1D] border border-slate-800 space-y-0.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-slate-200 truncate">{p.provider}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        p.verdict === 'MALICIOUS'
                          ? 'text-red-400'
                          : p.verdict === 'SUSPICIOUS'
                            ? 'text-amber-300'
                            : p.verdict === 'CLEAN'
                              ? 'text-emerald-400'
                              : 'text-slate-400'
                      }`}
                    >
                      {p.verdict}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">{p.status}</div>
                  <div className="text-[10px] text-slate-400 leading-snug">{p.details}</div>
                </div>
              ))}
            </div>

            {report.malwareReport.findings.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-red-300">Malware Findings (Human Investigation Required)</div>
                {report.malwareReport.findings.map((f) => (
                  <div key={f.id} className="p-2 rounded bg-red-950/25 border border-red-500/30 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-red-300 font-semibold">{f.threatCategory}</span>
                      <span className="text-slate-400">
                        {f.severity} · {f.confidenceLevel} · {f.detectionSource}
                      </span>
                    </div>
                    <div className="text-slate-200">{f.suspiciousIndicator}</div>
                    <div className="text-[11px] text-slate-400">Evidence: {f.evidence}</div>
                    <div className="text-[11px] text-amber-200">Action: {f.recommendedHumanAction}</div>
                  </div>
                ))}
              </div>
            )}

            {report.spamReport.findings.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-amber-300">Spam Findings (Human Review Required)</div>
                {report.spamReport.findings.map((f) => (
                  <div key={f.id} className="p-2 rounded bg-amber-950/25 border border-amber-500/30 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-amber-300 font-semibold">{f.classification}</span>
                      <span className="text-slate-400">
                        {f.severity} · {f.confidenceLevel}
                      </span>
                    </div>
                    <div className="text-slate-200">{f.suspiciousContentDetected}</div>
                    <div className="text-[11px] text-slate-400">Evidence: {f.evidence}</div>
                    <div className="text-[11px] text-amber-200">Action: {f.recommendedHumanAction}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Autonomous Crash Recovery & Recovery Verification */}
          <div className="p-3 rounded bg-[#0F172A] border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-sky-400" />
                HAWKEYE Auto-Repair &amp; Recovery Verification
              </span>
              <span
                className={`font-mono text-[10px] font-semibold ${
                  report.autoRepairExecution.repairStatus === 'SUCCEEDED'
                    ? 'text-emerald-400'
                    : report.autoRepairExecution.repairStatus === 'FAILED'
                      ? 'text-red-400'
                      : report.autoRepairExecution.repairStatus === 'AUTHORIZATION_REQUIRED'
                        ? 'text-amber-300'
                        : 'text-slate-400'
                }`}
              >
                {report.autoRepairExecution.repairStatus}
              </span>
            </div>
            <div className="text-[11px] text-slate-300">
              {report.autoRepairExecution.executed
                ? `Executed ${report.autoRepairExecution.authorizedOperation} on ${report.autoRepairExecution.targetInfrastructure}: ${report.autoRepairExecution.executionOutput}`
                : report.autoRepairExecution.skippedReason || report.autoRepairExecution.executionOutput}
            </div>
            {report.autoRepairExecution.verificationResult && (
              <div
                className={`p-2 rounded border text-[11px] flex items-start gap-2 ${
                  report.autoRepairExecution.verificationResult.recovered
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                    : 'bg-red-950/30 border-red-500/30 text-red-200'
                }`}
              >
                {report.autoRepairExecution.verificationResult.recovered ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-semibold">
                    Post-Repair Probe ({report.autoRepairExecution.verificationResult.status}):{' '}
                  </span>
                  {report.autoRepairExecution.verificationResult.details}
                </div>
              </div>
            )}
          </div>

          {/* Data Source Transparency */}
          <div className="p-2.5 rounded bg-[#0B1222] border border-slate-800/80 grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
            <div>
              <div className="font-mono text-[10px] uppercase text-sky-400 mb-0.5">External Probes Used</div>
              <div className="text-slate-300">{report.dataSourcesUsed.externalProbes.join(', ') || 'None'}</div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase text-emerald-400 mb-0.5">Authenticated Sources</div>
              <div className="text-slate-300">
                {report.dataSourcesUsed.authenticatedSources.join(', ') || 'None connected for this domain'}
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase text-slate-400 mb-0.5">Unavailable / Disconnected</div>
              <div className="text-slate-400">
                {report.dataSourcesUsed.unavailableSources.join(', ') || 'All checked'}
              </div>
            </div>
          </div>

          {/* Action Footer */}
          {(onOpenAutoRepair || onOpenFixHistory || (onInspectIncident && report.incidentId)) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {onOpenAutoRepair && (
                <button
                  type="button"
                  onClick={onOpenAutoRepair}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/35 text-sky-300 font-medium transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Open HAWKEYE &amp; Authorized Websites
                </button>
              )}
              {onOpenFixHistory && (
                <button
                  type="button"
                  onClick={onOpenFixHistory}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium transition-colors"
                >
                  View Website Scan History
                </button>
              )}
              {onInspectIncident && report.incidentId && (
                <button
                  type="button"
                  onClick={() => onInspectIncident(report.incidentId!)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 font-medium transition-colors"
                >
                  Inspect {report.incidentId}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
