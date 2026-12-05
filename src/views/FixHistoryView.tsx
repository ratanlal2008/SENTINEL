import React, { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import { Clock, Code2, Download, Eye, FileDown, GitCompare, Globe, Search, X } from 'lucide-react';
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 tracking-tight">Fix History &amp; Knowledge Base</h1>
          <p className="text-sm text-slate-400 mt-1">
            Permanent debugging and repair audit archive ({operatingMode} MODE). Historical evidence is retained even when repairs are rolled back.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0F172A] hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-md whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* View Switcher: Code Repair History vs Website Investigation History */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('code-history')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md border transition-colors ${
            activeTab === 'code-history'
              ? 'bg-sky-600/20 border-sky-500/45 text-sky-200'
              : 'bg-[#0F172A] border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          Code Repair History ({entries.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('website-scans')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors ${
            activeTab === 'website-scans'
              ? 'bg-sky-600/20 border-sky-500/45 text-sky-200'
              : 'bg-[#0F172A] border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          Website Investigation History ({websiteScans.length})
        </button>
      </div>

      {activeTab === 'website-scans' ? (
        <div className="space-y-4" data-testid="website-scan-history-panel">
          {/* Scan Filters & Compare Bar */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#0F172A] border border-slate-800 rounded-lg p-3.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={scanSearch}
                onChange={(e) => setScanSearch(e.target.value)}
                placeholder="Search website URL, hostname, or scan ID..."
                aria-label="Search website scans"
                className="w-full pl-9 pr-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
              />
            </div>

            <select
              value={scanStatusFilter}
              onChange={(e) => setScanStatusFilter(e.target.value)}
              aria-label="Filter website scans by status"
              className="px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-200"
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

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={compareIds.length !== 2}
                onClick={() => void handleRunComparison()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white transition-colors"
              >
                <GitCompare className="w-3.5 h-3.5" />
                Compare Selected ({compareIds.length}/2)
              </button>
            </div>
          </div>

          {/* Scan Comparison Diff Panel */}
          {comparisonResult && (
            <div className="bg-[#0F172A] border border-sky-500/40 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sky-300">Scan Comparison Summary</div>
                <button
                  type="button"
                  onClick={() => setComparisonResult(null)}
                  className="text-slate-400 hover:text-white"
                  aria-label="Close scan comparison"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-slate-200">{comparisonResult.diff.summary}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px]">
                <div className="p-3 rounded bg-[#090F1D] border border-slate-800 space-y-1">
                  <div className="text-slate-400">Baseline Scan: {comparisonResult.previous.scanId}</div>
                  <div className="text-slate-200">Status: {comparisonResult.previous.overallStatus}</div>
                  <div className="text-slate-300">
                    HTTP: {comparisonResult.previous.http.statusCode ?? 'N/A'} · Latency:{' '}
                    {comparisonResult.previous.http.responseTimeMs}ms
                  </div>
                  <div className="text-slate-400">
                    Malware: {comparisonResult.previous.malwareReport.findings.length} · Spam:{' '}
                    {comparisonResult.previous.spamReport.findings.length}
                  </div>
                </div>
                <div className="p-3 rounded bg-[#090F1D] border border-slate-800 space-y-1">
                  <div className="text-slate-400">Comparison Scan: {comparisonResult.current.scanId}</div>
                  <div className="text-slate-200">
                    Status: {comparisonResult.current.overallStatus} ({comparisonResult.diff.statusTransition})
                  </div>
                  <div className="text-slate-300">
                    HTTP: {comparisonResult.current.http.statusCode ?? 'N/A'} · Latency:{' '}
                    {comparisonResult.current.http.responseTimeMs}ms (
                    {comparisonResult.diff.latencyDeltaMs >= 0 ? '+' : ''}
                    {comparisonResult.diff.latencyDeltaMs}ms)
                  </div>
                  <div className="text-slate-400">
                    Malware: {comparisonResult.current.malwareReport.findings.length} · Spam:{' '}
                    {comparisonResult.current.spamReport.findings.length}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Website Scans Table */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-xs text-slate-400 bg-[#0B1222]">
                    <th className="py-2.5 px-3 font-medium">Compare</th>
                    <th className="py-2.5 px-3 font-medium">Website URL</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">HTTP / Latency</th>
                    <th className="py-2.5 px-3 font-medium">Malware (Det-Only)</th>
                    <th className="py-2.5 px-3 font-medium">Spam (Det-Only)</th>
                    <th className="py-2.5 px-3 font-medium">Auto-Repair</th>
                    <th className="py-2.5 px-3 font-medium">Scanned At</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {scansLoading ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        Loading website investigation history...
                      </td>
                    </tr>
                  ) : websiteScans.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">
                        No website URL scans recorded yet. Paste any website URL in SENTINEL AI to run a live investigation.
                      </td>
                    </tr>
                  ) : (
                    websiteScans.map((scan) => {
                      const st = getWebsiteStatusStyle(scan.overallStatus);
                      const checked = compareIds.includes(scan.scanId);
                      return (
                        <tr key={scan.scanId} className="hover:bg-slate-800/35">
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCompareSelection(scan.scanId)}
                              aria-label={`Select scan ${scan.scanId} for comparison`}
                              className="rounded border-slate-600 bg-slate-900"
                            />
                          </td>
                          <td className="py-3 px-3 font-mono text-sky-300 max-w-xs truncate" title={scan.websiteUrl}>
                            {scan.websiteUrl}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] border ${st.bg} ${st.border} ${st.text}`}
                            >
                              {scan.overallStatus}
                            </span>
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-300 whitespace-nowrap">
                            {scan.http.statusCode ?? 'ERR'} · {scan.http.responseTimeMs}ms
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-300 whitespace-nowrap">
                            {scan.malwareReport.status} ({scan.malwareReport.findings.length})
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-300 whitespace-nowrap">
                            {scan.spamReport.status} ({scan.spamReport.findings.length})
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap">
                            {scan.autoRepairExecution.repairStatus}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap">
                            {new Date(scan.completedAt).toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedScanModal(scan)}
                              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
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
        <>
      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#0F172A] border border-slate-800 rounded-lg p-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search incident ID, error type, root cause..."
            aria-label="Search fix history"
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
          />
        </div>
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          aria-label="Filter by outcome"
          className="px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-200"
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
          className="px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-200"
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

      {/* History Table */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 bg-[#0B1222]">
                <th className="py-2.5 px-3 font-medium">Incident ID</th>
                <th className="py-2.5 px-3 font-medium">Error Type</th>
                <th className="py-2.5 px-3 font-medium">Root Cause</th>
                <th className="py-2.5 px-3 font-medium">Date &amp; Time</th>
                <th className="py-2.5 px-3 font-medium">Repair Action</th>
                <th className="py-2.5 px-3 font-medium">Agent</th>
                <th className="py-2.5 px-3 font-medium">Test Result</th>
                <th className="py-2.5 px-3 font-medium">Deployment</th>
                <th className="py-2.5 px-3 font-medium">Final Outcome</th>
                <th className="py-2.5 px-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">Loading fix history...</td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-500">
                    No repair history entries match your filters in {operatingMode} mode.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-800/35">
                    <td className="py-3 px-3 font-mono text-sky-300 whitespace-nowrap">{entry.incidentId}</td>
                    <td className="py-3 px-3 text-slate-200 whitespace-nowrap">{entry.errorType}</td>
                    <td className="py-3 px-3 text-slate-300 max-w-xs truncate">{entry.rootCause}</td>
                    <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(entry.updatedAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-slate-300 max-w-xs truncate">{entry.repairAction}</td>
                    <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap">{entry.agentResponsible}</td>
                    <td className="py-3 px-3 font-mono whitespace-nowrap">
                      <span
                        className={
                          entry.testResult === 'PASSED'
                            ? 'text-emerald-400'
                            : entry.testResult === 'FAILED'
                              ? 'text-red-400'
                              : 'text-amber-400'
                        }
                      >
                        {entry.testResult}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-300 whitespace-nowrap">{entry.deploymentStatus}</td>
                    <td className="py-3 px-3"><IncidentStatusLabel status={entry.finalOutcome} /></td>
                    <td className="py-3 px-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openModal(entry, 'details')}
                        aria-label={`View details for ${entry.incidentId}`}
                        className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal(entry, 'code')}
                        aria-label={`View code changes for ${entry.incidentId}`}
                        className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        Code
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal(entry, 'timeline')}
                        aria-label={`View agent timeline for ${entry.incidentId}`}
                        className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        Timeline
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Website Scan Report Inspector Modal */}
      {selectedScanModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-label="Website Investigation Report Details"
        >
          <div className="w-full max-w-4xl bg-[#0F172A] border border-slate-700 rounded-lg p-5 space-y-3 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="text-base font-semibold text-slate-100">
                Website Investigation Report — {selectedScanModal.hostname}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedScanModal(null)}
                aria-label="Close website scan report"
                className="text-slate-400 hover:text-white"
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

      {/* History Inspector Modal */}
      {modalEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75" role="dialog" aria-modal="true" aria-label="Fix History Record Details">
          <div className="w-full max-w-3xl bg-[#0F172A] border border-slate-700 rounded-lg p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  {modalEntry.incidentId} · {modalEntry.errorType}
                </h2>
                <div className="text-xs font-mono text-slate-400 mt-0.5">
                  Record {modalEntry.id} · {modalEntry.approvalInfo}
                </div>
              </div>
              <button type="button" onClick={() => setModalEntry(null)} aria-label="Close history modal" className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
              {(['details', 'code', 'timeline'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setModalTab(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded capitalize ${
                    modalTab === tab ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab === 'code' ? 'Code Changes' : tab === 'timeline' ? 'Agent Execution Timeline' : 'Details'}
                </button>
              ))}
            </div>

            {modalTab === 'details' && (
              <div className="space-y-3 text-xs text-slate-300">
                <div><strong className="text-slate-400">Original Error:</strong> <span className="font-mono text-red-300">{modalEntry.originalError}</span></div>
                <div><strong className="text-slate-400">Root Cause:</strong> {modalEntry.rootCause}</div>
                <div><strong className="text-slate-400">AI Solution:</strong> {modalEntry.aiSolution}</div>
                <div><strong className="text-slate-400">Modified Files:</strong> <span className="font-mono">{modalEntry.modifiedFiles.join(', ') || 'None'}</span></div>
                <div><strong className="text-slate-400">Recovery Verification:</strong> <span className="text-emerald-300">{modalEntry.performanceAfterRepair}</span></div>
                <div><strong className="text-slate-400">Rollback Status:</strong> <span className="font-mono">{modalEntry.rollbackStatus}</span></div>
              </div>
            )}

            {modalTab === 'code' && (
              <pre className="p-4 text-xs font-mono bg-[#090F1D] border border-slate-800 rounded text-slate-200 overflow-x-auto whitespace-pre-wrap">
                {modalEntry.diffPreview || 'No code diff recorded for this entry.'}
              </pre>
            )}

            {modalTab === 'timeline' && (
              <div className="space-y-2.5">
                {modalEntry.agentTimeline.length === 0 ? (
                  <p className="text-xs text-slate-400">No agent execution timeline recorded.</p>
                ) : (
                  modalEntry.agentTimeline.map((run) => (
                    <div key={run.runId} className="p-3 bg-[#090F1D] border border-slate-800 rounded text-xs space-y-1">
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-sky-300 font-semibold">{run.agent}</span>
                        <span className={run.status === 'COMPLETED' ? 'text-emerald-400' : 'text-red-400'}>
                          {run.status} ({run.durationMs ?? 0}ms)
                        </span>
                      </div>
                      <div className="text-slate-400">{run.responsibility}</div>
                      {run.outputSummary && <div className="text-slate-200">{run.outputSummary}</div>}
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
