import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ClipboardPaste, FileCode2, Play, Plug, Search, Upload, X } from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { Incident, NormalizedLog, RepairRecord } from '../shared/types';
import { IncidentStatusLabel, SeverityLabel } from '../components/StatusText';
import { persistIncidentToFirestore } from '../lib/firestoreSync';

type EnrichedLog = NormalizedLog & { incidentStatus: Incident['status'] };

export const ErrorLogsView: React.FC = () => {
  const { operatingMode, dataRevision, bumpRevision, setActiveNav, navigateToIncident, showToast } = useSentinel();
  const [logs, setLogs] = useState<EnrichedLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('ALL');
  const [service, setService] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [selectedIncidentIds, setSelectedIncidentIds] = useState<string[]>([]);
  const [analyzing, setAnalyzing] = useState(false);

  // Paste logs modal state
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFormat, setPasteFormat] = useState<'auto' | 'log' | 'txt' | 'json' | 'jsonl' | 'csv'>('auto');
  const [submittingPaste, setSubmittingPaste] = useState(false);

  // Incident detail drawer state
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailData, setDetailData] = useState<{
    incident: Incident;
    relatedLogs: NormalizedLog[];
    repair: RepairRecord | null;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [analyzingDetail, setAnalyzingDetail] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchLogs = async () => {
    try {
      const res = await sentinelApi.getLogs({
        mode: operatingMode,
        search,
        severity,
        service,
        dateFrom: dateFrom || undefined,
      });
      setLogs(res.items);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operatingMode, search, severity, service, dateFrom, dataRevision]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const ext = file.name.split('.').pop()?.toLowerCase();
      const format =
        ext === 'json' || ext === 'jsonl' || ext === 'csv' || ext === 'log' || ext === 'txt' ? ext : 'auto';
      const res = await sentinelApi.ingestLogs({
        content: text,
        format,
        source: `upload:${file.name}`,
        mode: operatingMode,
      });
      for (const inc of res.createdIncidents) {
        persistIncidentToFirestore(inc).catch(() => undefined);
      }
      bumpRevision();
      showToast(
        'success',
        `Parsed ${res.ingestedLogs.length} log(s) from ${file.name}. Redacted ${res.redactionsTotal} sensitive value(s).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to ingest log file');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) {
      showToast('error', 'Paste at least one error log line before submitting.');
      return;
    }
    setSubmittingPaste(true);
    try {
      const res = await sentinelApi.ingestLogs({
        content: pasteText,
        format: pasteFormat,
        source: 'manual-paste',
        mode: operatingMode,
      });
      for (const inc of res.createdIncidents) {
        persistIncidentToFirestore(inc).catch(() => undefined);
      }
      setPasteText('');
      setPasteOpen(false);
      bumpRevision();
      showToast(
        'success',
        `Ingested ${res.ingestedLogs.length} entry(s); created ${res.createdIncidents.length} incident(s); redacted ${res.redactionsTotal} secret(s).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Log submission failed');
    } finally {
      setSubmittingPaste(false);
    }
  };

  const toggleSelectIncident = (incidentId: string) => {
    setSelectedIncidentIds((prev) =>
      prev.includes(incidentId) ? prev.filter((id) => id !== incidentId) : [...prev, incidentId]
    );
  };

  const handleAnalyzeSelected = async () => {
    const targets = selectedIncidentIds.length > 0 ? selectedIncidentIds : logs[0] ? [logs[0].incidentId] : [];
    if (targets.length === 0) {
      showToast('info', 'Select at least one error log entry to analyze.');
      return;
    }
    setAnalyzing(true);
    try {
      const uniqueTargets = Array.from(new Set(targets)).slice(0, 3);
      for (const id of uniqueTargets) {
        const res = await sentinelApi.analyzeIncident(id);
        persistIncidentToFirestore(res.incident).catch(() => undefined);
      }
      bumpRevision();
      showToast('success', `HAWKEYE Root Cause Analysis completed for ${uniqueTargets.length} incident(s).`);
      navigateToIncident('hawkeye', uniqueTargets[0]);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const openIncidentDetail = async (incidentId: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const res = await sentinelApi.getIncidentDetail(incidentId);
      setDetailData({ incident: res.incident, relatedLogs: res.relatedLogs, repair: res.repair });
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load incident details');
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleAnalyzeDrawerIncident = async () => {
    if (!detailData) return;
    setAnalyzingDetail(true);
    try {
      const res = await sentinelApi.analyzeIncident(detailData.incident.id);
      persistIncidentToFirestore(res.incident).catch(() => undefined);
      setDetailData((prev) => (prev ? { ...prev, incident: res.incident } : prev));
      bumpRevision();
      showToast('success', `Root Cause Analysis completed for ${res.incident.id}.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzingDetail(false);
    }
  };

  const hasActiveFilters = Boolean(search || severity !== 'ALL' || service !== 'ALL' || dateFrom);

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-5">
        <div>
          <h1 className="text-[26px] sm:text-[28px] font-bold text-[#F1F5FA] tracking-tight leading-tight">
            Error Logs
          </h1>
          <p className="text-[14.5px] text-[#94A3B8] mt-1.5">
            Search, filter, and investigate application errors with automatic secret redaction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".log,.txt,.json,.jsonl,.csv"
            onChange={handleFileUpload}
            className="hidden"
            aria-label="Upload Log File Input"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#94A3B8]" />
            Upload Log
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen(true)}
            className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap cursor-pointer"
          >
            <ClipboardPaste className="w-4 h-4 text-[#94A3B8]" />
            Paste Logs
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('integrations')}
            className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap cursor-pointer"
          >
            <Plug className="w-4 h-4 text-[#94A3B8]" />
            Connect Source
          </button>
          <button
            type="button"
            onClick={handleAnalyzeSelected}
            disabled={analyzing || logs.length === 0}
            className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-4.5 text-[13.5px] rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {analyzing
              ? 'Analyzing...'
              : selectedIncidentIds.length > 0
                ? `Analyze Selected (${selectedIncidentIds.length})`
                : 'Analyze Selected'}
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="surface-card p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search message, error type, ID..."
              aria-label="Search error logs"
              className="w-full h-10 pl-10 pr-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#F1F5FA] placeholder:text-[#64748B] focus:outline-none focus:border-[#16B9F4] transition-colors"
            />
          </div>
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            aria-label="Filter by severity"
            className="h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4] transition-colors"
          >
            <option value="ALL">All Severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
            <option value="INFORMATIONAL">Informational</option>
          </select>
          <select
            value={service}
            onChange={(e) => setService(e.target.value)}
            aria-label="Filter by service"
            className="h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4] transition-colors"
          >
            <option value="ALL">All Services</option>
            <option value="Frontend">Frontend</option>
            <option value="Backend">Backend</option>
            <option value="API">API</option>
            <option value="Database">Database</option>
            <option value="Authentication">Authentication</option>
            <option value="Server">Server</option>
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Filter from date"
            className="h-10 px-3.5 text-[13.5px] bg-[#0B1220] border border-slate-700/60 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4] transition-colors"
          />
        </div>
        {hasActiveFilters && (
          <div className="mt-3 pt-3 border-t border-slate-800/70 flex items-center justify-between text-[13px] text-[#94A3B8]">
            <span>Showing {logs.length} matching log{logs.length === 1 ? '' : 's'}</span>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSeverity('ALL');
                setService('ALL');
                setDateFrom('');
              }}
              className="text-[#16B9F4] hover:text-sky-300 font-medium cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        )}
      </div>

      {/* Logs Table */}
      <div className="surface-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[12px] text-[#94A3B8] bg-[#0B1220]/70">
                <th className="py-3.5 pl-4 pr-2 w-10">
                  <span className="sr-only">Select</span>
                </th>
                <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Time</th>
                <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Severity</th>
                <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Error Type</th>
                <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Service</th>
                <th className="py-3.5 px-2.5 font-medium">Error Message</th>
                <th className="py-3.5 px-2.5 font-medium whitespace-nowrap">Incident ID</th>
                <th className="py-3.5 pl-2.5 pr-4 font-medium whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-[13px]">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-[#94A3B8]">
                    Loading error logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 text-center">
                    <div className="max-w-sm mx-auto space-y-3">
                      <FileCode2 className="w-7 h-7 text-[#64748B] mx-auto" />
                      <div className="text-[14.5px] font-medium text-[#E2E8F0]">
                        No matching error logs in {operatingMode} mode
                      </div>
                      <p className="text-[13px] text-[#94A3B8]">
                        Upload a log file, paste stack traces, or connect a live webhook source to start investigating.
                      </p>
                      <button
                        type="button"
                        onClick={() => setPasteOpen(true)}
                        className="btn-secondary-tactile h-9 px-4 text-[13px] font-medium rounded-xl inline-flex items-center gap-2 cursor-pointer"
                      >
                        <ClipboardPaste className="w-3.5 h-3.5" />
                        Paste Error Logs
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-[#17243A]/65 transition-colors cursor-pointer"
                    onClick={() => openIncidentDetail(log.incidentId)}
                  >
                    <td className="py-3.5 pl-4 pr-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIncidentIds.includes(log.incidentId)}
                        onChange={() => toggleSelectIncident(log.incidentId)}
                        aria-label={`Select incident ${log.incidentId}`}
                        className="w-4 h-4 rounded border-slate-600 bg-[#0B1220] accent-[#16B9F4] cursor-pointer"
                      />
                    </td>
                    <td
                      className="py-3.5 px-2.5 font-mono text-[12px] text-[#94A3B8] whitespace-nowrap tabular-nums"
                      title={new Date(log.timestamp).toLocaleString()}
                    >
                      {new Date(log.timestamp).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3.5 px-2.5 whitespace-nowrap">
                      <SeverityLabel severity={log.level} />
                    </td>
                    <td className="py-3.5 px-2.5 text-[#F1F5FA] font-medium max-w-[165px] truncate" title={log.errorType}>
                      {log.errorType}
                    </td>
                    <td className="py-3.5 px-2.5 text-[#CBD5E1] whitespace-nowrap">{log.service}</td>
                    <td className="py-3.5 px-2.5 text-[12.5px] text-[#CBD5E1] max-w-[220px] xl:max-w-[260px] truncate font-mono" title={log.message}>
                      {log.message}
                      {log.duplicateCount > 1 && (
                        <span className="ml-1.5 text-[#64748B]">(&times;{log.duplicateCount})</span>
                      )}
                    </td>
                    <td className="py-3.5 px-2.5 font-mono text-[12.5px] text-[#16B9F4] whitespace-nowrap">
                      {log.incidentId}
                    </td>
                    <td className="py-3.5 pl-2.5 pr-4 whitespace-nowrap">
                      <IncidentStatusLabel status={log.incidentStatus} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paste Logs Modal */}
      {pasteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="paste-logs-title"
          onClick={() => setPasteOpen(false)}
        >
          <form
            onSubmit={handlePasteSubmit}
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated animate-modal-enter w-full max-w-2xl p-6 sm:p-7 space-y-5"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="paste-logs-title" className="text-[18px] font-semibold text-[#F1F5FA]">
                  Paste Error Logs
                </h2>
                <p className="text-[13.5px] text-[#94A3B8] mt-1">
                  Supports plain stack traces, JSON, JSONL, or CSV ({operatingMode} mode). Credentials, tokens, and emails are automatically redacted.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                aria-label="Close paste logs dialog"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <label htmlFor="paste-format-select" className="text-[13.5px] font-medium text-[#CBD5E1]">
                Log format
              </label>
              <select
                id="paste-format-select"
                value={pasteFormat}
                onChange={(e) => setPasteFormat(e.target.value as typeof pasteFormat)}
                className="h-9 px-3 text-[13.5px] bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#E2E8F0] focus:outline-none focus:border-[#16B9F4]"
              >
                <option value="auto">Auto-detect</option>
                <option value="log">Plain Log / Stack Trace</option>
                <option value="json">JSON</option>
                <option value="jsonl">JSONL</option>
                <option value="csv">CSV</option>
              </select>
            </div>

            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={9}
              placeholder={`2026-12-05T10:15:00Z ERROR [api-gateway] HTTP 500 Internal Server Error req_id=req_5512\n  at fetchUserProfile (/app/src/api/users.ts:74:18)`}
              aria-label="Raw error log content"
              className="w-full p-4 text-[13px] font-mono bg-[#0B1220] border border-slate-700/70 rounded-xl text-[#F1F5FA] placeholder:text-[#64748B] focus:outline-none focus:border-[#16B9F4] leading-relaxed"
            />

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="btn-secondary-tactile h-10 px-4 text-[13.5px] font-medium rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingPaste}
                className="btn-primary-tactile h-10 px-5 text-[13.5px] rounded-xl disabled:opacity-50 cursor-pointer"
              >
                {submittingPaste ? 'Ingesting & Redacting...' : 'Submit Logs'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detailed Incident Slide-Over Drawer */}
      {detailOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Incident Details"
          onClick={() => setDetailOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-drawer-in w-full max-w-2xl bg-[#0D1524] border-l border-slate-800/90 h-full overflow-y-auto p-6 sm:p-7 space-y-6"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-800/80 pb-5">
              <div>
                <h2 className="text-[20px] font-semibold text-[#F1F5FA]">
                  {detailData?.incident.id ?? 'Loading Incident...'}
                </h2>
                {detailData && (
                  <div className="mt-2 flex flex-wrap items-center gap-2.5 text-[13.5px] text-[#94A3B8]">
                    <SeverityLabel severity={detailData.incident.severity} />
                    <span className="text-[#475569]">·</span>
                    <span className="text-[#CBD5E1]">{detailData.incident.service}</span>
                    <span className="text-[#475569]">·</span>
                    <IncidentStatusLabel status={detailData.incident.status} />
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                aria-label="Close incident detail drawer"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-slate-800/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading || !detailData ? (
              <div className="py-16 text-center text-[14px] text-[#94A3B8]">Loading incident evidence...</div>
            ) : (
              <>
                <div className="space-y-2">
                  <h3 className="text-[13px] font-semibold text-[#94A3B8]">Error Message</h3>
                  <pre className="surface-inset p-4 text-[13px] font-mono text-red-300 whitespace-pre-wrap break-words leading-relaxed">
                    {detailData.incident.errorMessage}
                  </pre>
                </div>

                {detailData.incident.stackTrace && (
                  <div className="space-y-2">
                    <h3 className="text-[13px] font-semibold text-[#94A3B8]">Stack Trace (Redacted)</h3>
                    <pre className="surface-inset p-4 text-[12.5px] font-mono text-[#CBD5E1] whitespace-pre-wrap overflow-x-auto leading-relaxed">
                      {detailData.incident.stackTrace}
                    </pre>
                  </div>
                )}

                <div className="space-y-2">
                  <h3 className="text-[13px] font-semibold text-[#94A3B8]">Root Cause Analysis</h3>
                  {detailData.incident.rca ? (
                    <div className="surface-card p-4 space-y-2">
                      <div className="text-[14.5px] text-[#F1F5FA] font-medium leading-relaxed">
                        {detailData.incident.rca.primaryRootCause}
                      </div>
                      <div className="text-[12.5px] text-[#94A3B8] font-mono">
                        Confidence: {detailData.incident.rca.confidenceScore}% · Model: {detailData.incident.rca.modelUsed}
                      </div>
                    </div>
                  ) : (
                    <div className="surface-inset p-4 text-[13.5px] text-[#94A3B8]">
                      Not analyzed yet. Run Root Cause Analysis below or open this incident in HAWKEYE.
                    </div>
                  )}
                </div>

                {detailData.incident.debugging && (
                  <div className="space-y-2">
                    <h3 className="text-[13px] font-semibold text-[#94A3B8]">Proposed Fix Summary</h3>
                    <div className="surface-card p-4 space-y-2">
                      <div className="font-mono text-[13px] text-[#16B9F4]">
                        {detailData.incident.debugging.problematicCodeLocation}
                      </div>
                      <p className="text-[13.5px] text-[#CBD5E1] leading-relaxed">
                        {detailData.incident.debugging.proposedFixSummary}
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <h3 className="text-[13px] font-semibold text-[#94A3B8]">
                    Related Normalized Logs ({detailData.relatedLogs.length})
                  </h3>
                  <div className="space-y-2.5">
                    {detailData.relatedLogs.map((rl) => (
                      <div key={rl.id} className="surface-inset p-3.5 text-[12.5px] font-mono text-[#CBD5E1] space-y-1.5">
                        <div className="text-[#64748B]">
                          {new Date(rl.timestamp).toLocaleString()} · {rl.source} · Redacted secrets: {rl.redactionCount}
                        </div>
                        <div className="break-words leading-relaxed">{rl.rawRedacted}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-slate-800/80">
                  {!detailData.incident.rca && (
                    <button
                      type="button"
                      onClick={handleAnalyzeDrawerIncident}
                      disabled={analyzingDetail}
                      className="btn-secondary-tactile h-10 px-4 text-[13.5px] font-medium rounded-xl inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-[#16B9F4]" />
                      {analyzingDetail ? 'Analyzing...' : 'Analyze Error'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDetailOpen(false);
                      navigateToIncident('hawkeye', detailData.incident.id);
                    }}
                    className="btn-primary-tactile h-10 px-5 text-[13.5px] rounded-xl inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span>Open in HAWKEYE</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
