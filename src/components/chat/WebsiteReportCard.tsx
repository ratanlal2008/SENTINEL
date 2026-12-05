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
        text: 'text-[#22C55E]',
        border: 'border-[#22C55E]/35',
        bg: 'bg-[#22C55E]/10',
      };
    case 'Degraded':
    case 'Malware Suspected':
    case 'Spam Suspected':
    case 'Verification Pending':
      return {
        text: 'text-[#F97316]',
        border: 'border-[#F97316]/35',
        bg: 'bg-[#F97316]/12',
      };
    case 'Repair Running':
      return {
        text: 'text-[#3B82F6]',
        border: 'border-[#3B82F6]/35',
        bg: 'bg-[#3B82F6]/12',
      };
    default:
      return {
        text: 'text-[#EF4444]',
        border: 'border-[#EF4444]/40',
        bg: 'bg-[#EF4444]/10',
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
      className="mt-2.5 mb-2.5 rounded-lg border border-[#383838] bg-[#111111] overflow-hidden text-xs"
    >
      {/* Top Status Banner */}
      <div className="px-3.5 py-2.5 bg-[#1C1C1C] border-b border-[#383838] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-[#F97316] shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {safeHref ? (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono font-semibold text-[#F97316] hover:underline truncate max-w-[260px] sm:max-w-[380px] inline-flex items-center gap-1"
                >
                  <span className="truncate">{report.websiteUrl}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              ) : (
                <span className="font-mono font-semibold text-[#F5F5F5] truncate">{report.websiteUrl}</span>
              )}
              <span className="font-mono text-[10px] text-[#8A8A8A]">{report.scanId}</span>
            </div>
            <div className="text-[11px] text-[#B3B3B3] font-mono mt-0.5">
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
                ? 'bg-[#22C55E]/10 border-[#22C55E]/35 text-[#22C55E]'
                : 'bg-[#292929]/80 border-[#383838] text-[#B3B3B3]'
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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-3 border-b border-[#383838]">
        <div className="p-2 rounded bg-[#1C1C1C] border border-[#383838]">
          <div className="text-[10px] uppercase tracking-wider text-[#B3B3B3]">DNS Resolution</div>
          <div
            className={`font-mono font-semibold mt-0.5 ${
              report.dns.status === 'RESOLVED' ? 'text-[#22C55E]' : 'text-[#EF4444]'
            }`}
          >
            {report.dns.status}
          </div>
          <div className="text-[10px] font-mono text-[#B3B3B3] truncate mt-0.5">
            {report.dns.ipv4[0] || report.dns.ipv6[0] || report.dns.error || 'No record'} ({report.dns.resolutionTimeMs}ms)
          </div>
        </div>

        <div className="p-2 rounded bg-[#1C1C1C] border border-[#383838]">
          <div className="text-[10px] uppercase tracking-wider text-[#B3B3B3] flex items-center gap-1">
            <Lock className="w-3 h-3 text-[#B3B3B3]" />
            <span>SSL / TLS</span>
          </div>
          <div
            className={`font-mono font-semibold mt-0.5 ${
              report.tls.status === 'VALID'
                ? 'text-[#22C55E]'
                : report.tls.status === 'EXPIRING_SOON' || report.tls.status === 'NOT_APPLICABLE'
                  ? 'text-[#F97316]'
                  : 'text-[#EF4444]'
            }`}
          >
            {report.tls.status}
          </div>
          <div className="text-[10px] font-mono text-[#B3B3B3] truncate mt-0.5">
            {report.tls.daysRemaining !== null
              ? `${report.tls.daysRemaining}d left · ${report.tls.protocol || 'TLS'}`
              : report.tls.error || 'HTTP (no TLS)'}
          </div>
        </div>

        <div className="p-2 rounded bg-[#1C1C1C] border border-[#383838]">
          <div className="text-[10px] uppercase tracking-wider text-[#B3B3B3]">HTTP Response</div>
          <div
            className={`font-mono font-semibold mt-0.5 ${
              report.http.statusCode && report.http.statusCode < 400
                ? 'text-[#22C55E]'
                : report.http.statusCode && report.http.statusCode < 500
                  ? 'text-[#F97316]'
                  : 'text-[#EF4444]'
            }`}
          >
            {report.http.statusCode ? `HTTP ${report.http.statusCode}` : report.http.errorCode || 'UNREACHABLE'}
          </div>
          <div className="text-[10px] font-mono text-[#B3B3B3] truncate mt-0.5">
            {report.http.responseTimeMs}ms · {report.http.redirectChain.length} redirect(s)
          </div>
        </div>

        <div className="p-2 rounded bg-[#1C1C1C] border border-[#383838]">
          <div className="text-[10px] uppercase tracking-wider text-[#B3B3B3]">Security Headers</div>
          <div className="font-mono font-semibold text-[#F5F5F5] mt-0.5">
            {report.securityHeaders.present.length} present · {report.securityHeaders.missing.length} missing
          </div>
          <div className="text-[10px] font-mono text-[#B3B3B3] truncate mt-0.5">
            {report.securityHeaders.serverHeader ? `Server: ${report.securityHeaders.serverHeader}` : 'Passive header check'}
          </div>
        </div>
      </div>

      {/* Three Domain Detection Summary Cards: Crash, Malware (Detection-Only), Spam (Detection-Only) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 p-3 border-b border-[#383838]">
        {/* Crash Detection */}
        <div className="p-2.5 rounded bg-[#1C1C1C] border border-[#383838] space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-[#F5F5F5] flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#F97316]" />
              Crash Detection
            </span>
            <span
              className={`font-mono text-[10px] font-semibold ${
                report.crashReport.isCrashDetected
                  ? 'text-[#EF4444]'
                  : report.crashReport.isDegraded
                    ? 'text-[#F97316]'
                    : 'text-[#22C55E]'
              }`}
            >
              {report.crashReport.classification}
            </span>
          </div>
          <p className="text-[11px] text-[#B3B3B3] leading-relaxed">{report.crashReport.summary}</p>
        </div>

        {/* Malware Detection (Strictly Detection-Only) */}
        <div className="p-2.5 rounded bg-[#1C1C1C] border border-[#383838] space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-[#F5F5F5] flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#F97316]" />
              Malware Detection
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#292929] border border-[#383838] text-[#F97316]">
              DETECTION-ONLY
            </span>
          </div>
          <div
            className={`font-mono text-[11px] font-semibold ${
              report.malwareReport.status === 'Healthy'
                ? 'text-[#22C55E]'
                : report.malwareReport.status === 'Malware Suspected'
                  ? 'text-[#F97316]'
                  : 'text-[#EF4444]'
            }`}
          >
            {report.malwareReport.status} ({report.malwareReport.findings.length} finding
            {report.malwareReport.findings.length === 1 ? '' : 's'})
          </div>
          <p className="text-[11px] text-[#B3B3B3] leading-relaxed">{report.malwareReport.summary}</p>
          <div className="text-[10px] font-mono text-[#8A8A8A] pt-0.5">
            Auto-Repair: BLOCKED BY POLICY (Manual remediation only)
          </div>
        </div>

        {/* Spam Detection (Strictly Detection-Only) */}
        <div className="p-2.5 rounded bg-[#1C1C1C] border border-[#383838] space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-[#F5F5F5] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-[#F97316]" />
              Spam Detection
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#292929] border border-[#383838] text-[#F97316]">
              DETECTION-ONLY
            </span>
          </div>
          <div
            className={`font-mono text-[11px] font-semibold ${
              report.spamReport.status === 'Healthy'
                ? 'text-[#22C55E]'
                : report.spamReport.status === 'Spam Suspected'
                  ? 'text-[#F97316]'
                  : 'text-[#EF4444]'
            }`}
          >
            {report.spamReport.status} ({report.spamReport.findings.length} finding
            {report.spamReport.findings.length === 1 ? '' : 's'})
          </div>
          <p className="text-[11px] text-[#B3B3B3] leading-relaxed">{report.spamReport.summary}</p>
          <div className="text-[10px] font-mono text-[#8A8A8A] pt-0.5">
            Auto-Repair: BLOCKED BY POLICY (Content never auto-edited)
          </div>
        </div>
      </div>

      {/* Expand/Collapse Deep Diagnostics Toggle */}
      <button
        type="button"
        onClick={() => setDetailsExpanded((v) => !v)}
        className="w-full px-3.5 py-2 bg-[#1A1A1A] hover:bg-[#292929]/60 border-b border-[#383838] flex items-center justify-between text-[11px] font-medium text-[#F97316] transition-colors"
      >
        <span>
          {detailsExpanded
            ? 'Hide Root Cause, Security Intelligence Providers, Auto-Repair & Data Sources'
            : 'Show Root Cause, Threat Intelligence, Auto-Repair & Data Sources'}
        </span>
        {detailsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {detailsExpanded && (
        <div className="p-3.5 space-y-3 bg-[#111111]">
          {/* Root Cause Analysis */}
          <div className="p-3 rounded bg-[#1C1C1C] border border-[#383838] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F5F5F5]">Root Cause Analysis</span>
              <span className="font-mono text-[10px] text-[#F97316]">
                Confidence: {report.rootCauseReport.confidenceLevel}% · {report.rootCauseReport.errorCategory}
              </span>
            </div>
            <p className="text-[#F5F5F5] leading-relaxed">{report.rootCauseReport.mostLikelyRootCause}</p>
            {report.rootCauseReport.supportingEvidence.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#B3B3B3]">
                {report.rootCauseReport.supportingEvidence.map((ev, i) => (
                  <li key={i}>{ev}</li>
                ))}
              </ul>
            )}
            <div className="text-[11px] text-[#B3B3B3] pt-1">
              <strong className="text-[#B3B3B3]">Recommended Solution: </strong>
              {report.rootCauseReport.recommendedSolution}
            </div>
            {report.rootCauseReport.missingInformation.length > 0 && (
              <div className="text-[11px] text-[#F97316]/90">
                <strong>Missing Telemetry: </strong>
                {report.rootCauseReport.missingInformation.join(' | ')}
              </div>
            )}
          </div>

          {/* Threat Intelligence Provider Statuses & Findings */}
          <div className="p-3 rounded bg-[#1C1C1C] border border-[#383838] space-y-2">
            <div className="font-semibold text-[#F5F5F5]">Security Intelligence Providers</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {report.malwareReport.providerStatuses.map((p) => (
                <div key={p.provider} className="p-2 rounded bg-[#111111] border border-[#383838] space-y-0.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-[#F5F5F5] truncate">{p.provider}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        p.verdict === 'MALICIOUS'
                          ? 'text-[#EF4444]'
                          : p.verdict === 'SUSPICIOUS'
                            ? 'text-[#F97316]'
                            : p.verdict === 'CLEAN'
                              ? 'text-[#22C55E]'
                              : 'text-[#B3B3B3]'
                      }`}
                    >
                      {p.verdict}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-[#8A8A8A]">{p.status}</div>
                  <div className="text-[10px] text-[#B3B3B3] leading-snug">{p.details}</div>
                </div>
              ))}
            </div>

            {report.malwareReport.findings.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-[#EF4444]">Malware Findings (Human Investigation Required)</div>
                {report.malwareReport.findings.map((f) => (
                  <div key={f.id} className="p-2 rounded bg-[#EF4444]/10 border border-[#EF4444]/30 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-[#EF4444] font-semibold">{f.threatCategory}</span>
                      <span className="text-[#B3B3B3]">
                        {f.severity} · {f.confidenceLevel} · {f.detectionSource}
                      </span>
                    </div>
                    <div className="text-[#F5F5F5]">{f.suspiciousIndicator}</div>
                    <div className="text-[11px] text-[#B3B3B3]">Evidence: {f.evidence}</div>
                    <div className="text-[11px] text-[#F97316]">Action: {f.recommendedHumanAction}</div>
                  </div>
                ))}
              </div>
            )}

            {report.spamReport.findings.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-[#F97316]">Spam Findings (Human Review Required)</div>
                {report.spamReport.findings.map((f) => (
                  <div key={f.id} className="p-2 rounded bg-[#F97316]/12 border border-[#F97316]/30 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-[#F97316] font-semibold">{f.classification}</span>
                      <span className="text-[#B3B3B3]">
                        {f.severity} · {f.confidenceLevel}
                      </span>
                    </div>
                    <div className="text-[#F5F5F5]">{f.suspiciousContentDetected}</div>
                    <div className="text-[11px] text-[#B3B3B3]">Evidence: {f.evidence}</div>
                    <div className="text-[11px] text-[#F97316]">Action: {f.recommendedHumanAction}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Autonomous Crash Recovery & Recovery Verification */}
          <div className="p-3 rounded bg-[#1C1C1C] border border-[#383838] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F5F5F5] flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-[#F97316]" />
                HAWKEYE Auto-Repair &amp; Recovery Verification
              </span>
              <span
                className={`font-mono text-[10px] font-semibold ${
                  report.autoRepairExecution.repairStatus === 'SUCCEEDED'
                    ? 'text-[#22C55E]'
                    : report.autoRepairExecution.repairStatus === 'FAILED'
                      ? 'text-[#EF4444]'
                      : report.autoRepairExecution.repairStatus === 'AUTHORIZATION_REQUIRED'
                        ? 'text-[#F97316]'
                        : 'text-[#B3B3B3]'
                }`}
              >
                {report.autoRepairExecution.repairStatus}
              </span>
            </div>
            <div className="text-[11px] text-[#B3B3B3]">
              {report.autoRepairExecution.executed
                ? `Executed ${report.autoRepairExecution.authorizedOperation} on ${report.autoRepairExecution.targetInfrastructure}: ${report.autoRepairExecution.executionOutput}`
                : report.autoRepairExecution.skippedReason || report.autoRepairExecution.executionOutput}
            </div>
            {report.autoRepairExecution.verificationResult && (
              <div
                className={`p-2 rounded border text-[11px] flex items-start gap-2 ${
                  report.autoRepairExecution.verificationResult.recovered
                    ? 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#22C55E]'
                    : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]'
                }`}
              >
                {report.autoRepairExecution.verificationResult.recovered ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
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
          <div className="p-2.5 rounded bg-[#1A1A1A] border border-[#383838] grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
            <div>
              <div className="font-mono text-[10px] uppercase text-[#F97316] mb-0.5">External Probes Used</div>
              <div className="text-[#B3B3B3]">{report.dataSourcesUsed.externalProbes.join(', ') || 'None'}</div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase text-[#22C55E] mb-0.5">Authenticated Sources</div>
              <div className="text-[#B3B3B3]">
                {report.dataSourcesUsed.authenticatedSources.join(', ') || 'None connected for this domain'}
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase text-[#B3B3B3] mb-0.5">Unavailable / Disconnected</div>
              <div className="text-[#B3B3B3]">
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
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#F97316]/20 hover:bg-[#F97316]/30 border border-[#F97316]/35 text-[#F97316] font-medium transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Open HAWKEYE &amp; Authorized Websites
                </button>
              )}
              {onOpenFixHistory && (
                <button
                  type="button"
                  onClick={onOpenFixHistory}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#292929] hover:bg-[#383838] border border-[#383838] text-[#F5F5F5] font-medium transition-colors"
                >
                  View Website Scan History
                </button>
              )}
              {onInspectIncident && report.incidentId && (
                <button
                  type="button"
                  onClick={() => onInspectIncident(report.incidentId!)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#292929] hover:bg-[#383838] border border-[#383838] text-[#F97316] font-medium transition-colors"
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
