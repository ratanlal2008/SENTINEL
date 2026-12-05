import React, { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, Plug, Play, Search, Upload, X } from 'lucide-react';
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
      showToast('success', `HAWKEYE Stage 1 (Root Cause Analysis) completed for ${uniqueTargets.length} incident(s).`);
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

  return (
    <div className="space-y-5">
      {/* Header & Action Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 tracking-tight">Error Logs</h1>
          <p className="text-sm text-slate-400 mt-1">
            Normalized, deduplicated, and secret-redacted logs ({operatingMode} MODE). Click any row for full incident details.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0F172A] hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Log File
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0F172A] hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            Paste Logs
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('integrations')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0F172A] hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <Plug className="w-3.5 h-3.5" />
            Connect Log Source
          </button>
          <button
            type="button"
            onClick={handleAnalyzeSelected}
            disabled={analyzing || logs.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {analyzing
              ? 'Analyzing...'
              : selectedIncidentIds.length > 0
                ? `Analyze Selected (${selectedIncidentIds.length})`
                : 'Analyze Selected Errors'}
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-[#0F172A] border border-slate-800 rounded-lg p-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search message, error type, incident ID..."
            aria-label="Search error logs"
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#090F1D] border border-slate-700/80 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          aria-label="Filter by severity"
          className="px-3 py-2 text-xs bg-[#090F1D] border border-slate-700/80 rounded-md text-slate-200 focus:outline-none focus:border-sky-500"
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
          className="px-3 py-2 text-xs bg-[#090F1D] border border-slate-700/80 rounded-md text-slate-200 focus:outline-none focus:border-sky-500"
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
          className="px-3 py-2 text-xs bg-[#090F1D] border border-slate-700/80 rounded-md text-slate-200 focus:outline-none focus:border-sky-500"
        />
      </div>

      {/* 7-Column Error Logs Table */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 bg-[#0B1222]">
                <th className="py-2.5 px-3 w-10">
                  <span className="sr-only">Select</span>
                </th>
                <th className="py-2.5 px-3 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium">Severity</th>
                <th className="py-2.5 px-3 font-medium">Error Type</th>
                <th className="py-2.5 px-3 font-medium">Service</th>
                <th className="py-2.5 px-3 font-medium">Error Message</th>
                <th className="py-2.5 px-3 font-medium">Incident ID</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    Loading logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500 space-y-2">
                    <div>No matching logs found in {operatingMode} mode.</div>
                    <button
                      type="button"
                      onClick={() => setPasteOpen(true)}
                      className="text-xs text-sky-400 hover:text-sky-300 font-medium"
                    >
                      Paste or upload your first error log
                    </button>
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-800/40 transition-colors cursor-pointer"
                    onClick={() => openIncidentDetail(log.incidentId)}
                  >
                    <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIncidentIds.includes(log.incidentId)}
                        onChange={() => toggleSelectIncident(log.incidentId)}
                        aria-label={`Select incident ${log.incidentId}`}
                        className="rounded border-slate-600 bg-[#090F1D]"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3">
                      <SeverityLabel severity={log.level} />
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-200 whitespace-nowrap">{log.errorType}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-300 whitespace-nowrap">{log.service}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-200 max-w-md truncate font-mono">
                      {log.message}
                      {log.duplicateCount > 1 && (
                        <span className="ml-2 text-slate-500">(&times;{log.duplicateCount})</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-sky-300 whitespace-nowrap">{log.incidentId}</td>
                    <td className="py-2.5 px-3">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75" role="dialog" aria-modal="true" aria-labelledby="paste-logs-title">
          <form
            onSubmit={handlePasteSubmit}
            className="w-full max-w-2xl bg-[#0F172A] border border-slate-700 rounded-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="paste-logs-title" className="text-base font-semibold text-slate-100">
                Paste Error Logs ({operatingMode} Mode)
              </h2>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                aria-label="Close paste logs dialog"
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Supports plain stack traces, JSON, JSONL, or CSV. Passwords, Bearer tokens, JWTs, API keys, and emails are automatically redacted by the Log Collection Agent.
            </p>
            <div className="flex items-center gap-3">
              <label htmlFor="paste-format-select" className="text-xs text-slate-300">
                Format:
              </label>
              <select
                id="paste-format-select"
                value={pasteFormat}
                onChange={(e) => setPasteFormat(e.target.value as typeof pasteFormat)}
                className="px-2.5 py-1.5 text-xs bg-[#090F1D] border border-slate-700 rounded text-slate-200"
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
              className="w-full p-3 text-xs font-mono bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingPaste}
                className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-500 rounded-md disabled:opacity-50"
              >
                {submittingPaste ? 'Ingesting & Redacting...' : 'Submit Logs'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detailed Incident Drawer */}
      {detailOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70" role="dialog" aria-modal="true" aria-label="Incident Details">
          <div className="w-full max-w-2xl bg-[#0B1222] border-l border-slate-800 h-full overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-100">
                  {detailData?.incident.id ?? 'Loading Incident...'}
                </h2>
                {detailData && (
                  <div className="mt-1 flex items-center gap-3 text-xs text-slate-400">
                    <SeverityLabel severity={detailData.incident.severity} />
                    <span>·</span>
                    <span>{detailData.incident.service}</span>
                    <span>·</span>
                    <IncidentStatusLabel status={detailData.incident.status} />
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                aria-label="Close incident detail drawer"
                className="p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading || !detailData ? (
              <div className="py-12 text-center text-sm text-slate-400">Loading incident evidence...</div>
            ) : (
              <>
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-400">Error Message</h3>
                  <pre className="p-3 text-xs font-mono bg-[#090F1D] border border-slate-800 rounded-md text-red-300 whitespace-pre-wrap break-words">
                    {detailData.incident.errorMessage}
                  </pre>
                </div>

                {detailData.incident.stackTrace && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-400">Stack Trace (Redacted)</h3>
                    <pre className="p-3 text-xs font-mono bg-[#090F1D] border border-slate-800 rounded-md text-slate-300 whitespace-pre-wrap overflow-x-auto">
                      {detailData.incident.stackTrace}
                    </pre>
                  </div>
                )}

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-400">Root Cause Analysis</h3>
                  {detailData.incident.rca ? (
                    <div className="p-4 bg-[#0F172A] border border-slate-800 rounded-md space-y-2 text-sm">
                      <div className="text-slate-100 font-medium">{detailData.incident.rca.primaryRootCause}</div>
                      <div className="text-xs text-slate-400 font-mono">
                        Confidence: {detailData.incident.rca.confidenceScore}% · Model: {detailData.incident.rca.modelUsed}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">Not analyzed yet. Run Root Cause Analysis below.</p>
                  )}
                </div>

                {detailData.incident.debugging && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-400">Proposed Solution</h3>
                    <div className="p-4 bg-[#0F172A] border border-slate-800 rounded-md space-y-2 text-xs text-slate-300">
                      <div className="font-mono text-sky-300">{detailData.incident.debugging.problematicCodeLocation}</div>
                      <p>{detailData.incident.debugging.proposedFixSummary}</p>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-400">
                    Related Normalized Logs ({detailData.relatedLogs.length})
                  </h3>
                  <div className="space-y-2">
                    {detailData.relatedLogs.map((rl) => (
                      <div key={rl.id} className="p-3 bg-[#090F1D] border border-slate-800 rounded text-xs font-mono text-slate-300">
                        <div className="text-slate-500 mb-1">
                          {new Date(rl.timestamp).toLocaleString()} · {rl.source} · Redacted secrets: {rl.redactionCount}
                        </div>
                        <div className="break-words">{rl.rawRedacted}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setDetailOpen(false);
                      navigateToIncident('hawkeye', detailData.incident.id);
                    }}
                    className="px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md"
                  >
                    Open in HAWKEYE (RCA, Debugging &amp; Auto-Repair)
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
