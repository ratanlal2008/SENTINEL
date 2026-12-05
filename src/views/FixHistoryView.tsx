import React, { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  CheckCircle2,
  Clock,
  Code2,
  Download,
  Eye,
  FileDown,
  GitCompare,
  Globe,
  History,
  RotateCcw,
  Search,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { FixHistoryEntry, WebsiteInvestigationReport } from '../shared/types';
import { IncidentStatusLabel } from '../components/StatusText';
import { WebsiteReportCard, getWebsiteStatusStyle } from '../components/chat/WebsiteReportCard';

export const FixHistoryView: React.FC = () => {
  const { operatingMode, dataRevision, navigateToIncident, setActiveNav, showToast } = useSentinel();
  const [activeTab, setActiveTab] = useState<'code-history' | 'website-scans'>('code-history');
  const [entries, setEntries] = useState<FixHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [outcome, setOutcome] = useState('ALL');
  const [service, setService] = useState('ALL');

  const [modalEntry, setModalEntry] = useState<FixHistoryEntry | null>(null);
  const [modalTab, setModalTab] = useState<'details' | 'code' | 'timeline'>('details');

  // Website investigation history state
  const [websiteScans, setWebsiteScans] = useState<WebsiteInvestigationReport[]>([]);
  const [scansLoading, setScansLoading] = useState(false);
  const [scanSearch, setScanSearch] = useState('');
  const [scanStatusFilter, setScanStatusFilter] = useState('ALL');
  const [selectedScanModal, setSelectedScanModal] = useState<WebsiteInvestigationReport | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparisonResult, setComparisonResult] = useState<{
    previous: WebsiteInvestigationReport;
    current: WebsiteInvestigationReport;
    diff: {
      statusChanged: boolean;
      statusTransition: string;
      httpStatusTransition: string;
      latencyDeltaMs: number;
      malwareFindingsDelta: number;
      spamFindingsDelta: number;
      summary: string;
    };
  } | null>(null);

  useEffect(() => {
    sentinelApi
      .getHistory({ mode: operatingMode, search, outcome, service })
      .then((res) => setEntries(res.items))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [operatingMode, search, outcome, service, dataRevision]);

  useEffect(() => {
    setScansLoading(true);
    sentinelApi
      .getWebsiteScanHistory({
        mode: operatingMode,
        search: scanSearch || undefined,
        status: scanStatusFilter,
      })
      .then((res) => setWebsiteScans(res.items))
      .catch(() => undefined)
      .finally(() => setScansLoading(false));
  }, [operatingMode, scanSearch, scanStatusFilter, dataRevision]);

  const toggleCompareSelection = (scanId: string) => {
    setComparisonResult(null);
    setCompareIds((prev) => {
      if (prev.includes(scanId)) return prev.filter((id) => id !== scanId);
      if (prev.length >= 2) return [prev[1], scanId];
      return [...prev, scanId];
    });
  };

  const handleRunComparison = async () => {
    if (compareIds.length !== 2) return;
    try {
      const res = await sentinelApi.compareWebsiteScans(compareIds[0], compareIds[1]);
      setComparisonResult(res);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to compare selected scans.');
    }
  };

  const handleExportCsv = () => {
    if (entries.length === 0) {
      showToast('info', 'No history records available to export.');
      return;
    }
    const headers = [
      'History ID',
      'Incident ID',
      'Error Type',
      'Service',
      'Root Cause',
      'Date & Time',
      'Repair Action',
      'Agent Responsible',
      'Test Result',
      'Deployment Status',
      'Final Outcome',
    ];
    const escapeCsv = (val: string) => `"${String(val).replace(/"/g, '""')}"`;
    const rows = entries.map((e) =>
      [
        e.id,
        e.incidentId,
        e.errorType,
        e.service,
        e.rootCause,
        e.updatedAt,
        e.repairAction,
        e.agentResponsible,
        e.testResult,
        e.deploymentStatus,
        e.finalOutcome,
      ]
        .map(escapeCsv)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `project-sentinel-fix-history-${operatingMode.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', `Exported ${entries.length} history record(s) to CSV.`);
  };

  const handleExportPdf = () => {
    if (entries.length === 0) {
      showToast('info', 'No history records available to export.');
      return;
    }
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text(`Project Sentinel — Fix History Report (${operatingMode} MODE)`, 14, 18);
    doc.setFontSize(9);
    doc.text(`Generated: ${new Date().toLocaleString()} | Total Records: ${entries.length}`, 14, 25);

    let y = 34;
    for (const entry of entries) {
      if (y > 265) {
        doc.addPage();
        y = 20;
      }
      doc.setFontSize(11);
      doc.text(`${entry.incidentId} — ${entry.errorType} [${entry.finalOutcome}]`, 14, y);
      y += 5;
      doc.setFontSize(8.5);
      const lines = doc.splitTextToSize(
        `Service: ${entry.service} | Agent: ${entry.agentResponsible} | Tests: ${entry.testResult} | Deploy: ${entry.deploymentStatus}\n` +
          `Root Cause: ${entry.rootCause}\n` +
          `Repair Action: ${entry.repairAction}\n` +
          `Recovery Verification: ${entry.performanceAfterRepair}`,
        180
      );
      doc.text(lines, 14, y);
      y += lines.length * 4.2 + 6;
    }

    doc.save(`project-sentinel-fix-history-${operatingMode.toLowerCase()}.pdf`);
    showToast('success', `Exported ${entries.length} history record(s) to PDF.`);
  };

  const openModal = (entry: FixHistoryEntry, tab: 'details' | 'code' | 'timeline') => {
    setModalEntry(entry);
    setModalTab(tab);
  };

  // Summary metrics strictly computed from loaded backend entries
  const totalRepairs = entries.length;
  const successfulCount = entries.filter(
    (e) => e.finalOutcome === 'VERIFIED' || e.finalOutcome === 'APPLIED'
  ).length;
  const failedCount = entries.filter(
    (e) => e.finalOutcome === 'TEST_FAILED' || e.finalOutcome === 'REPAIR_FAILED'
  ).length;
  const rolledBackCount = entries.filter((e) => e.finalOutcome === 'ROLLED_BACK').length;

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] sm:text-[28px] font-bold text-[#F1F5FA] tracking-tight leading-tight">
            Fix History
          </h1>
          <p className="text-[14.5px] text-[#94A3B8] mt-1.5">
            Review previous debugging, autonomous recovery, and website investigation records.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#94A3B8]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-4.5 text-[13.5px] rounded-xl whitespace-nowrap cursor-pointer"
          >
            <FileDown className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>

      {/* 4 Summary Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="surface-elevated p-5 space-y-2">
          <div className="flex items-center justify-between text-[13px] text-[#94A3B8]">
            <span>Total Repairs</span>
            <Wrench className="w-4 h-4 text-[#16B9F4]" />
          </div>
          <div className="text-[28px] font-bold text-[#F1F5FA] tabular-nums leading-none">{totalRepairs}</div>
        </div>
        <div className="surface-elevated p-5 space-y-2">
          <div className="flex items-center justify-between text-[13px] text-[#94A3B8]">
            <span>Successful</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-[28px] font-bold text-emerald-400 tabular-nums leading-none">{successfulCount}</div>
        </div>
        <div className="surface-elevated p-5 space-y-2">
          <div className="flex items-center justify-between text-[13px] text-[#94A3B8]">
            <span>Failed</span>
            <XCircle className="w-4 h-4 text-red-400" />
          </div>
          <div className="text-[28px] font-bold text-red-400 tabular-nums leading-none">{failedCount}</div>
        </div>
        <div className="surface-elevated p-5 space-y-2">
          <div className="flex items-center justify-between text-[13px] text-[#94A3B8]">
            <span>Rolled Back</span>
            <RotateCcw className="w-4 h-4 text-amber-300" />
          </div>
          <div className="text-[28px] font-bold text-amber-300 tabular-nums leading-none">{rolledBackCount}</div>
        </div>
      </div>

      {/* Segmented View Switcher */}
      <div className="control-segment inline-flex flex-wrap p-1 rounded-xl gap-1 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('code-history')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-medium rounded-lg transition-colors cursor-pointer ${
            activeTab === 'code-history'
              ? 'bg-[#17243A] text-[#F1F5FA] shadow-sm'
              : 'text-[#94A3B8] hover:text-[#F1F5FA]'
          }`}
        >
          <History className="w-4 h-4 text-[#16B9F4]" />
          Code Repair History ({entries.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('website-scans')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-medium rounded-lg transition-colors cursor-pointer ${
            activeTab === 'website-scans'
              ? 'bg-[#17243A] text-[#F1F5FA] shadow-sm'
              : 'text-[#94A3B8] hover:text-[#F1F5FA]'
          }`}
        >
          <Globe className="w-4 h-4 text-[#16B9F4]" />
          Website Investigation History ({websiteScans.length})
        </button>
      </div>

      {activeTab === 'website-scans' ? (
        <div className="space-y-5" data-testid="website-scan-history-panel">
          {/* Scan Filters & Compare Bar */}
          <div className="surface-card p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={scanSearch}
                onChange={(e) => setScanSearch(e.target.value)}
                placeholder="Search website URL or scan ID..."
                aria-label="Search website scans"
                className="w-full h-10 pl-10 pr-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#F1F5FA] placeholder:text-[#64748B] focus:outline-none focus:border-[#16B9F4]"
              />
            </div>

            <select
              value={scanStatusFilter}
              onChange={(e) => setScanStatusFilter(e.target.value)}
              aria-label="Filter website scans by status"
              className="h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4]"
            >
              <option value="ALL">All Website Statuses</option>
              <option value="Healthy">Healthy</option>
              <option value="Degraded">Degraded</option>
              <option value="Critical">Critical</option>
              <option value="Unavailable">Unavailable</option>
              <option value="Repaired">Repaired</option>
              <option value="Recovery Failed">Recovery Failed</option>
              <option value="Malware Suspected">Malware Suspected</option>
              <option value="Malware Detected">Malware Detected</option>
              <option value="Spam Suspected">Spam Suspected</option>
              <option value="Spam Detected">Spam Detected</option>
            </select>

            <div className="flex items-center justify-end">
              <button
                type="button"
                disabled={compareIds.length !== 2}
                onClick={() => void handleRunComparison()}
                className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] rounded-xl disabled:opacity-40 cursor-pointer"
              >
                <GitCompare className="w-4 h-4" />
                Compare Selected ({compareIds.length}/2)
              </button>
            </div>
          </div>

          {/* Scan Comparison Diff Panel */}
          {comparisonResult && (
            <div className="surface-card p-5 space-y-4 border-[#16B9F4]/35">
              <div className="flex items-center justify-between">
                <div className="text-[15px] font-semibold text-[#16B9F4]">Scan Comparison Summary</div>
                <button
                  type="button"
                  onClick={() => setComparisonResult(null)}
                  className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 cursor-pointer"
                  aria-label="Close scan comparison"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[14px] text-[#E2E8F0] leading-relaxed">{comparisonResult.diff.summary}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-mono text-[12.5px]">
                <div className="surface-inset p-4 space-y-1.5">
                  <div className="text-[#94A3B8]">Baseline: {comparisonResult.previous.scanId}</div>
                  <div className="text-[#F1F5FA]">Status: {comparisonResult.previous.overallStatus}</div>
                  <div className="text-[#CBD5E1]">
                    HTTP: {comparisonResult.previous.http.statusCode ?? 'N/A'} · Latency:{' '}
                    {comparisonResult.previous.http.responseTimeMs}ms
                  </div>
                  <div className="text-[#94A3B8]">
                    Malware: {comparisonResult.previous.malwareReport.findings.length} · Spam:{' '}
                    {comparisonResult.previous.spamReport.findings.length}
                  </div>
                </div>
                <div className="surface-inset p-4 space-y-1.5">
                  <div className="text-[#94A3B8]">Comparison: {comparisonResult.current.scanId}</div>
                  <div className="text-[#F1F5FA]">
                    Status: {comparisonResult.current.overallStatus} ({comparisonResult.diff.statusTransition})
                  </div>
                  <div className="text-[#CBD5E1]">
                    HTTP: {comparisonResult.current.http.statusCode ?? 'N/A'} · Latency:{' '}
                    {comparisonResult.current.http.responseTimeMs}ms (
                    {comparisonResult.diff.latencyDeltaMs >= 0 ? '+' : ''}
                    {comparisonResult.diff.latencyDeltaMs}ms)
                  </div>
                  <div className="text-[#94A3B8]">
                    Malware: {comparisonResult.current.malwareReport.findings.length} · Spam:{' '}
                    {comparisonResult.current.spamReport.findings.length}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Website Scans Table */}
          <div className="surface-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[12.5px] text-[#94A3B8] bg-[#0B1220]/70">
                    <th className="py-3.5 px-4 font-medium">Compare</th>
                    <th className="py-3.5 px-4 font-medium">Website URL</th>
                    <th className="py-3.5 px-4 font-medium">Status</th>
                    <th className="py-3.5 px-4 font-medium">HTTP / Latency</th>
                    <th className="py-3.5 px-4 font-medium">Malware</th>
                    <th className="py-3.5 px-4 font-medium">Spam</th>
                    <th className="py-3.5 px-4 font-medium">Scanned At</th>
                    <th className="py-3.5 px-4 font-medium text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-[13.5px]">
                  {scansLoading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#94A3B8]">
                        Loading website investigation history...
                      </td>
                    </tr>
                  ) : websiteScans.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#94A3B8]">
                        No website URL scans recorded yet. Paste a website URL in Sentinel AI to run a live investigation.
                      </td>
                    </tr>
                  ) : (
                    websiteScans.map((scan) => {
                      const st = getWebsiteStatusStyle(scan.overallStatus);
                      const checked = compareIds.includes(scan.scanId);
                      return (
                        <tr key={scan.scanId} className="hover:bg-[#17243A]/60 transition-colors">
                          <td className="py-3.5 px-4">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCompareSelection(scan.scanId)}
                              aria-label={`Select scan ${scan.scanId} for comparison`}
                              className="w-4 h-4 rounded border-slate-600 bg-[#0B1220] accent-[#16B9F4] cursor-pointer"
                            />
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[13px] text-[#16B9F4] max-w-xs truncate" title={scan.websiteUrl}>
                            {scan.websiteUrl}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className={`text-[13px] font-medium ${st.text}`}>{scan.overallStatus}</span>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[13px] text-[#CBD5E1] whitespace-nowrap tabular-nums">
                            {scan.http.statusCode ?? 'ERR'} · {scan.http.responseTimeMs}ms
                          </td>
                          <td className="py-3.5 px-4 text-[13px] text-[#CBD5E1] whitespace-nowrap">
                            {scan.malwareReport.status} ({scan.malwareReport.findings.length})
                          </td>
                          <td className="py-3.5 px-4 text-[13px] text-[#CBD5E1] whitespace-nowrap">
                            {scan.spamReport.status} ({scan.spamReport.findings.length})
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[12.5px] text-[#94A3B8] whitespace-nowrap tabular-nums">
                            {new Date(scan.completedAt).toLocaleString()}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedScanModal(scan)}
                              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#16B9F4] hover:text-sky-300 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Code History Filters */}
          <div className="surface-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search incident ID, error type, root cause..."
                aria-label="Search fix history"
                className="w-full h-10 pl-10 pr-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#F1F5FA] placeholder:text-[#64748B] focus:outline-none focus:border-[#16B9F4]"
              />
            </div>
            <select
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              aria-label="Filter by outcome"
              className="h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4]"
            >
              <option value="ALL">All Outcomes</option>
              <option value="VERIFIED">Verified</option>
              <option value="AWAITING_APPROVAL">Awaiting Approval</option>
              <option value="APPLIED">Applied</option>
              <option value="ROLLED_BACK">Rolled Back</option>
              <option value="TEST_FAILED">Test Failed</option>
            </select>
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              aria-label="Filter history by service"
              className="h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4]"
            >
              <option value="ALL">All Services</option>
              <option value="Frontend">Frontend</option>
              <option value="Backend">Backend</option>
              <option value="API">API</option>
              <option value="Database">Database</option>
              <option value="Authentication">Authentication</option>
              <option value="Server">Server</option>
            </select>
          </div>

          {/* Clean 7-Column History Table */}
          <div className="surface-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[12px] text-[#94A3B8] bg-[#0B1220]/70">
                    <th className="py-3.5 pl-4 pr-2.5 font-medium whitespace-nowrap">Incident ID</th>
                    <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Error Type</th>
                    <th className="py-3.5 px-2.5 font-medium">Root Cause</th>
                    <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Date</th>
                    <th className="py-3.5 px-2.5 font-medium">Recovery Action</th>
                    <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Outcome</th>
                    <th className="py-3.5 pl-2.5 pr-4 font-medium text-right whitespace-nowrap">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-[13px]">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#94A3B8]">
                        Loading fix history...
                      </td>
                    </tr>
                  ) : entries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#94A3B8]">
                        No repair history records match your filters in {operatingMode} mode.
                      </td>
                    </tr>
                  ) : (
                    entries.map((entry) => (
                      <tr
                        key={entry.id}
                        onClick={() => openModal(entry, 'details')}
                        className="hover:bg-[#17243A]/60 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 pl-4 pr-2.5 font-mono text-[12.5px] text-[#16B9F4] whitespace-nowrap">
                          {entry.incidentId}
                        </td>
                        <td className="py-3.5 px-2.5 text-[#F1F5FA] font-medium max-w-[155px] truncate" title={entry.errorType}>
                          {entry.errorType}
                        </td>
                        <td className="py-3.5 px-2.5 text-[#CBD5E1] max-w-[180px] truncate" title={entry.rootCause}>
                          {entry.rootCause}
                        </td>
                        <td className="py-3.5 px-2.5 font-mono text-[12px] text-[#94A3B8] whitespace-nowrap tabular-nums">
                          {new Date(entry.updatedAt).toLocaleDateString()}
                        </td>
                        <td className="py-3.5 px-2.5 text-[#CBD5E1] max-w-[180px] truncate" title={entry.repairAction}>
                          {entry.repairAction}
                        </td>
                        <td className="py-3.5 px-2.5 whitespace-nowrap">
                          <IncidentStatusLabel status={entry.finalOutcome} />
                        </td>
                        <td
                          className="py-3.5 pl-2.5 pr-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openModal(entry, 'details')}
                            aria-label={`View details for ${entry.incidentId}`}
                            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#16B9F4] hover:text-sky-300 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Report
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Website Scan Report Inspector Modal */}
      {selectedScanModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Website Investigation Report Details"
          onClick={() => setSelectedScanModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated animate-modal-enter w-full max-w-4xl p-6 space-y-4 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
              <h2 className="text-[18px] font-semibold text-[#F1F5FA]">
                Website Investigation Report — {selectedScanModal.hostname}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedScanModal(null)}
                aria-label="Close website scan report"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <WebsiteReportCard
              report={selectedScanModal}
              onOpenAutoRepair={() => {
                setSelectedScanModal(null);
                setActiveNav('hawkeye');
              }}
              onInspectIncident={(incId) => {
                setSelectedScanModal(null);
                navigateToIncident('hawkeye', incId);
              }}
            />
          </div>
        </div>
      )}

      {/* Structured Recovery Report Modal */}
      {modalEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Fix History Record Details"
          onClick={() => setModalEntry(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated animate-modal-enter w-full max-w-3xl p-6 sm:p-7 space-y-5 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
              <div>
                <h2 className="text-[18px] font-semibold text-[#F1F5FA]">
                  {modalEntry.incidentId} · {modalEntry.errorType}
                </h2>
                <div className="text-[13px] text-[#94A3B8] mt-1">
                  {modalEntry.service} · Agent: {modalEntry.agentResponsible} · {modalEntry.approvalInfo}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalEntry(null)}
                aria-label="Close history modal"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="control-segment inline-flex p-1 rounded-xl gap-1">
              {(['details', 'code', 'timeline'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setModalTab(tab)}
                  className={`px-3.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors cursor-pointer ${
                    modalTab === tab ? 'bg-[#17243A] text-[#F1F5FA]' : 'text-[#94A3B8] hover:text-[#F1F5FA]'
                  }`}
                >
                  {tab === 'code' ? 'Code Diff' : tab === 'timeline' ? 'Agent Timeline' : 'Recovery Report'}
                </button>
              ))}
            </div>

            {modalTab === 'details' && (
              <div className="space-y-4 text-[14px] text-[#CBD5E1]">
                <div className="surface-inset p-4 space-y-1.5">
                  <div className="text-[12.5px] font-semibold text-[#94A3B8]">Original Error</div>
                  <div className="font-mono text-[13px] text-red-300 break-words">{modalEntry.originalError}</div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="surface-inset p-4 space-y-1.5">
                    <div className="text-[12.5px] font-semibold text-[#94A3B8]">Root Cause</div>
                    <p className="text-[13.5px] text-[#F1F5FA] leading-relaxed">{modalEntry.rootCause}</p>
                  </div>
                  <div className="surface-inset p-4 space-y-1.5">
                    <div className="text-[12.5px] font-semibold text-[#94A3B8]">Recovery Solution</div>
                    <p className="text-[13.5px] text-[#F1F5FA] leading-relaxed">{modalEntry.aiSolution}</p>
                  </div>
                </div>
                <div className="surface-inset p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                  <div>
                    <span className="text-[#94A3B8]">Test Result: </span>
                    <span
                      className={`font-mono font-medium ${
                        modalEntry.testResult === 'PASSED'
                          ? 'text-emerald-400'
                          : modalEntry.testResult === 'FAILED'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {modalEntry.testResult}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#94A3B8]">Deployment: </span>
                    <span className="font-mono text-[#F1F5FA]">{modalEntry.deploymentStatus}</span>
                  </div>
                  <div>
                    <span className="text-[#94A3B8]">Modified Files: </span>
                    <span className="font-mono text-[#16B9F4]">{modalEntry.modifiedFiles.join(', ') || 'None'}</span>
                  </div>
                  <div>
                    <span className="text-[#94A3B8]">Rollback Status: </span>
                    <span className="font-mono text-[#F1F5FA]">{modalEntry.rollbackStatus}</span>
                  </div>
                </div>
                <div className="surface-inset p-4 space-y-1">
                  <div className="text-[12.5px] font-semibold text-[#94A3B8]">Recovery Verification</div>
                  <p className="text-[13.5px] text-emerald-300 leading-relaxed">{modalEntry.performanceAfterRepair}</p>
                </div>
              </div>
            )}

            {modalTab === 'code' && (
              <pre className="surface-inset p-4 text-[12.5px] font-mono text-[#E2E8F0] overflow-x-auto whitespace-pre-wrap leading-relaxed">
                {modalEntry.diffPreview || 'No code diff recorded for this entry.'}
              </pre>
            )}

            {modalTab === 'timeline' && (
              <div className="space-y-3">
                {modalEntry.agentTimeline.length === 0 ? (
                  <p className="text-[13.5px] text-[#94A3B8]">No agent execution timeline recorded.</p>
                ) : (
                  modalEntry.agentTimeline.map((run) => (
                    <div key={run.runId} className="surface-inset p-4 text-[13px] space-y-1.5">
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-[#16B9F4] font-semibold">{run.agent}</span>
                        <span className={run.status === 'COMPLETED' ? 'text-emerald-400' : 'text-red-400'}>
                          {run.status} ({run.durationMs ?? 0}ms)
                        </span>
                      </div>
                      <div className="text-[#94A3B8]">{run.responsibility}</div>
                      {run.outputSummary && <div className="text-[#E2E8F0]">{run.outputSummary}</div>}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
