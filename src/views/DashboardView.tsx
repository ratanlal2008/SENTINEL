import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { DashboardCharts, DashboardMetrics, Incident } from '../shared/types';
import { IncidentStatusLabel, SeverityLabel } from '../components/StatusText';

const SEVERITY_COLORS: Record<string, string> = {
  Critical: '#EF4444',
  High: '#F97316',
  Medium: '#F59E0B',
  Low: '#38BDF8',
};

const REPAIR_BAR_COLORS = ['#38BDF8', '#22D3EE', '#818CF8', '#0EA5E9', '#10B981', '#EF4444'];

export const DashboardView: React.FC = () => {
  const { operatingMode, dataRevision, setActiveNav, navigateToIncident, showToast } = useSentinel();
  const [timeframe, setTimeframe] = useState<'hour' | 'day' | 'week' | 'month'>('day');
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [recentIncidents, setRecentIncidents] = useState<Incident[]>([]);
  const [connectedSources, setConnectedSources] = useState(0);
  const [totalSources, setTotalSources] = useState(8);

  const loadDashboard = async () => {
    try {
      const res = await sentinelApi.dashboard(operatingMode, timeframe);
      setMetrics(res.metrics);
      setCharts(res.charts);
      setRecentIncidents(res.recentIncidents);
      setConnectedSources(res.connectedSources);
      setTotalSources(res.totalSources);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load dashboard telemetry');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operatingMode, timeframe, dataRevision]);

  const kpiCards = [
    {
      label: 'Total Errors',
      value: metrics ? metrics.totalErrors.toLocaleString() : '—',
      tone: 'text-slate-100',
      sub: operatingMode === 'DEMO' ? 'Demo dataset total' : 'Ingested live events',
      action: () => setActiveNav('error-logs'),
    },
    {
      label: 'Critical Errors',
      value: metrics ? metrics.criticalErrors.toLocaleString() : '—',
      tone: (metrics?.criticalErrors ?? 0) > 0 ? 'text-red-400' : 'text-emerald-400',
      sub: 'Severity CRITICAL',
      action: () => setActiveNav('error-logs'),
    },
    {
      label: 'Active Incidents',
      value: metrics ? metrics.activeIncidents.toLocaleString() : '—',
      tone: (metrics?.activeIncidents ?? 0) > 0 ? 'text-amber-400' : 'text-emerald-400',
      sub: 'Open investigation / repair',
      action: () => setActiveNav('hawkeye'),
    },
    {
      label: 'Resolved Incidents',
      value: metrics ? metrics.resolvedIncidents.toLocaleString() : '—',
      tone: 'text-emerald-400',
      sub: 'Applied or Verified',
      action: () => setActiveNav('fix-history'),
    },
    {
      label: 'Website Uptime',
      value: metrics?.websiteUptimePct !== null && metrics?.websiteUptimePct !== undefined ? `${metrics.websiteUptimePct}%` : 'N/A',
      tone: 'text-sky-400',
      sub: metrics?.websiteUptimePct !== null ? 'Measured availability' : 'Connect telemetry source',
      action: () => setActiveNav('live-monitoring'),
    },
    {
      label: 'Average Response Time',
      value: metrics?.avgResponseTimeMs !== null && metrics?.avgResponseTimeMs !== undefined ? `${metrics.avgResponseTimeMs} ms` : 'N/A',
      tone: 'text-cyan-400',
      sub: metrics?.avgResponseTimeMs !== null ? 'Server median latency' : 'No latency snapshots',
      action: () => setActiveNav('live-monitoring'),
    },
    {
      label: 'Pending Repairs',
      value: metrics ? metrics.pendingRepairs.toLocaleString() : '—',
      tone: (metrics?.pendingRepairs ?? 0) > 0 ? 'text-amber-300' : 'text-slate-300',
      sub: 'Awaiting test or approval',
      action: () => setActiveNav('hawkeye'),
    },
    {
      label: 'Successful Repairs',
      value: metrics ? metrics.successfulRepairs.toLocaleString() : '—',
      tone: 'text-emerald-400',
      sub: 'Verified post-deployment',
      action: () => setActiveNav('fix-history'),
    },
  ];

  const totalSeverityCount = charts?.severityDistribution.reduce((s, d) => s + d.count, 0) ?? 0;

  return (
    <div className="space-y-6">
      {/* Mode Context Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 tracking-tight">Reliability Operations Overview</h1>
          <p className="text-sm text-slate-400 mt-1">
            {operatingMode === 'DEMO'
              ? 'DEMO DATA ACTIVE — Sample telemetry loaded to evaluate ingestion, Gemini RCA, sandbox testing, and approval workflows. No external website is connected.'
              : `LIVE MODE ACTIVE — Showing real ingested logs and telemetry from ${connectedSources}/${totalSources} connected sources.`}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveNav('error-logs')}
            className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Ingest Error Logs
          </button>
          <button
            type="button"
            onClick={loadDashboard}
            aria-label="Refresh dashboard metrics"
            className="p-2 text-slate-300 hover:text-white bg-[#0F172A] border border-slate-800 hover:border-slate-700 rounded-md transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 8 Overview Metric Cards */}
      <section aria-label="Overview Metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.action}
            className="text-left bg-[#0F172A] border border-slate-800/90 hover:border-slate-700 rounded-lg p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <div className="text-xs font-medium text-slate-400">{card.label}</div>
            <div className={`mt-2 text-2xl font-bold font-mono tabular-nums ${card.tone}`}>{card.value}</div>
            <div className="mt-1.5 text-xs text-slate-500 flex items-center justify-between">
              <span>{card.sub}</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-600" />
            </div>
          </button>
        ))}
      </section>

      {/* Live Mode Empty Prompt */}
      {operatingMode === 'LIVE' && (metrics?.totalErrors ?? 0) === 0 && (
        <div className="bg-[#0F172A] border border-slate-800 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">No Live Website Errors Recorded Yet</h2>
            <p className="text-sm text-slate-400">
              LIVE MODE displays strictly real data. Upload or paste production logs, send a webhook to <code className="font-mono text-sky-400">/api/webhooks/logs</code>, or connect Sentry/Datadog/GitHub on the Integrations page.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveNav('integrations')}
              className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md whitespace-nowrap"
            >
              Configure Integrations
            </button>
            <button
              type="button"
              onClick={() => setActiveNav('error-logs')}
              className="px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md whitespace-nowrap"
            >
              Upload / Paste Logs
            </button>
          </div>
        </div>
      )}

      {/* 6 Interactive Charts Grid */}
      <section aria-label="Interactive Telemetry Charts" className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Chart 1: Website Error Trends */}
        <div className="bg-[#0F172A] border border-slate-800/90 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Website Error Trends</h2>
              <p className="text-xs text-slate-400">
                {operatingMode === 'DEMO' ? 'Demo dataset · ' : 'Live stream · '}Critical, warning, and informational volume
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#090F1D] rounded-md border border-slate-800" role="group" aria-label="Error trend timeframe">
              {(['hour', 'day', 'week', 'month'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors whitespace-nowrap ${
                    timeframe === tf ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={charts?.errorTrends ?? []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="bucket" tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0B1222', borderColor: '#334155', fontSize: '12px' }}
                  labelStyle={{ color: '#E2E8F0' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line type="monotone" dataKey="critical" name="Critical / High" stroke="#EF4444" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="warning" name="Warning" stroke="#F59E0B" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="informational" name="Informational / Low" stroke="#38BDF8" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Error Severity Distribution (Donut) */}
        <div className="bg-[#0F172A] border border-slate-800/90 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Error Severity Distribution</h2>
              <p className="text-xs text-slate-400">Click any segment to drill into filtered error logs</p>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">{totalSeverityCount} events</span>
          </div>
          <div className="h-64 w-full">
            {totalSeverityCount > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={charts?.severityDistribution ?? []}
                    dataKey="count"
                    nameKey="severity"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={88}
                    paddingAngle={3}
                    onClick={() => setActiveNav('error-logs')}
                    className="cursor-pointer"
                  >
                    {(charts?.severityDistribution ?? []).map((entry) => (
                      <Cell key={entry.severity} fill={SEVERITY_COLORS[entry.severity] ?? '#38BDF8'} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ backgroundColor: '#0B1222', borderColor: '#334155', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No severity distribution data in {operatingMode} mode.
              </div>
            )}
          </div>
        </div>

        {/* Chart 3: Errors by Website Component */}
        <div className="bg-[#0F172A] border border-slate-800/90 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Errors by Website Component</h2>
            <p className="text-xs text-slate-400">Frontend, Backend, API, Database, Authentication, and Server breakdown</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts?.errorsByComponent ?? []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis
                  dataKey="component"
                  interval={0}
                  tickFormatter={(v: string) => (v === 'Authentication' ? 'Auth' : v)}
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  stroke="#334155"
                />
                <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                <Tooltip contentStyle={{ backgroundColor: '#0B1222', borderColor: '#334155', fontSize: '12px' }} />
                <Bar dataKey="count" name="Errors" fill="#0EA5E9" radius={[4, 4, 0, 0]} onClick={() => setActiveNav('error-logs')} className="cursor-pointer" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 4: Website Latency & Error Rate */}
        <div className="bg-[#0F172A] border border-slate-800/90 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Website Latency &amp; Error Rate</h2>
            <p className="text-xs text-slate-400">General monitoring telemetry: response time (ms), API latency (ms), and HTTP error rate (%)</p>
          </div>
          <div className="h-64 w-full">
            {(charts?.websitePerformance.length ?? 0) > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={charts?.websitePerformance ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis dataKey="time" tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                  <YAxis yAxisId="left" tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                  <YAxis yAxisId="right" orientation="right" tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                  <Tooltip contentStyle={{ backgroundColor: '#0B1222', borderColor: '#334155', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line yAxisId="left" type="monotone" dataKey="responseTimeMs" name="Response Time (ms)" stroke="#22D3EE" strokeWidth={2} />
                  <Line yAxisId="left" type="monotone" dataKey="apiLatencyMs" name="API Latency (ms)" stroke="#38BDF8" strokeWidth={2} />
                  <Line yAxisId="right" type="monotone" dataKey="errorRatePct" name="Error Rate (%)" stroke="#EF4444" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No monitoring telemetry snapshots recorded in {operatingMode} mode yet.
              </div>
            )}
          </div>
        </div>

        {/* Chart 5: Repair Statistics */}
        <div className="bg-[#0F172A] border border-slate-800/90 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Repair Statistics</h2>
            <p className="text-xs text-slate-400">Fixes generated, tested, approved, applied, verified, and rolled back</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts?.repairStatistics ?? []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="stage" interval={0} tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                <Tooltip contentStyle={{ backgroundColor: '#0B1222', borderColor: '#334155', fontSize: '12px' }} />
                <Bar dataKey="count" name="Repairs" radius={[4, 4, 0, 0]} onClick={() => setActiveNav('hawkeye')} className="cursor-pointer">
                  {(charts?.repairStatistics ?? []).map((entry, idx) => (
                    <Cell key={entry.stage} fill={REPAIR_BAR_COLORS[idx % REPAIR_BAR_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 6: Most Frequently Occurring Errors */}
        <div className="bg-[#0F172A] border border-slate-800/90 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Most Frequently Occurring Errors</h2>
            <p className="text-xs text-slate-400">Ranked by occurrence count and affected website component</p>
          </div>
          <div className="h-64 w-full">
            {(charts?.frequentErrors.length ?? 0) > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={(charts?.frequentErrors ?? []).map((f) => {
                    const fullLabel = `${f.errorType} (${f.service})`;
                    const shortBase = f.errorType.length > 22 ? `${f.errorType.slice(0, 21)}…` : f.errorType;
                    return {
                      ...f,
                      fullLabel,
                      label: `${shortBase} · ${f.service === 'Authentication' ? 'Auth' : f.service}`,
                    };
                  })}
                  layout="vertical"
                  margin={{ top: 4, right: 18, left: 6, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} stroke="#334155" />
                  <YAxis type="category" dataKey="label" interval={0} width={190} tick={{ fill: '#CBD5E1', fontSize: 11 }} stroke="#334155" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0B1222', borderColor: '#334155', fontSize: '12px' }}
                    labelFormatter={(_, payload) =>
                      (payload?.[0]?.payload as { fullLabel?: string } | undefined)?.fullLabel ?? ''
                    }
                  />
                  <Bar dataKey="count" name="Occurrences" fill="#22D3EE" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No frequent error patterns recorded yet.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Active Incidents Quick Drill-Down Table */}
      <section className="bg-[#0F172A] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Recent Incidents</h2>
            <p className="text-xs text-slate-400">Select an incident to inspect root cause analysis or open auto-repair</p>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('error-logs')}
            className="text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
          >
            View All Logs
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400 bg-[#0B1222]">
                <th className="py-2.5 px-4 font-medium">Incident ID</th>
                <th className="py-2.5 px-4 font-medium">Severity</th>
                <th className="py-2.5 px-4 font-medium">Service</th>
                <th className="py-2.5 px-4 font-medium">Error Summary</th>
                <th className="py-2.5 px-4 font-medium text-right">Count</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {recentIncidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 text-sm">
                    No incidents recorded in {operatingMode} mode.
                  </td>
                </tr>
              ) : (
                recentIncidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-slate-800/35 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-sky-300 whitespace-nowrap">{inc.id}</td>
                    <td className="py-3 px-4"><SeverityLabel severity={inc.severity} /></td>
                    <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">{inc.service}</td>
                    <td className="py-3 px-4 text-slate-200 max-w-md truncate">{inc.errorMessage}</td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-300 tabular-nums">{inc.occurrenceCount}</td>
                    <td className="py-3 px-4"><IncidentStatusLabel status={inc.status} /></td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => navigateToIncident('hawkeye', inc.id)}
                        className="text-xs font-medium text-sky-400 hover:text-sky-300"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
