import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  CheckCircle2,
  Crosshair,
  FileSearch,
  Globe,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { type NavSection, useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { AgentName, DashboardCharts, DashboardMetrics, Incident } from '../shared/types';
import { IncidentStatusLabel, SeverityLabel } from '../components/StatusText';

type TrendRange = 'day' | 'week' | 'month';

const TREND_OPTIONS: Array<{ id: TrendRange; label: string }> = [
  { id: 'day', label: '24 Hours' },
  { id: 'week', label: '7 Days' },
  { id: 'month', label: '30 Days' },
];

export const DashboardView: React.FC = () => {
  const {
    operatingMode,
    dataRevision,
    setActiveNav,
    navigateToIncident,
    settings,
    activeAgents,
    hawkeyeStatus,
    learningDashboard,
    showToast,
  } = useSentinel();

  const [timeframe, setTimeframe] = useState<TrendRange>('day');
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [recentIncidents, setRecentIncidents] = useState<Incident[]>([]);
  const [connectedSources, setConnectedSources] = useState(0);

  const loadDashboard = async () => {
    try {
      const res = await sentinelApi.dashboard(operatingMode, timeframe);
      setMetrics(res.metrics);
      setCharts(res.charts);
      setRecentIncidents(res.recentIncidents);
      setConnectedSources(res.connectedSources);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load dashboard overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operatingMode, timeframe, dataRevision]);

  const totalIncidents = useMemo(() => {
    if (!metrics) return null;
    return metrics.activeIncidents + metrics.resolvedIncidents;
  }, [metrics]);

  const primaryKpis = [
    {
      label: 'Total Incidents',
      value: totalIncidents !== null ? totalIncidents.toLocaleString() : '—',
      sub: metrics ? `${metrics.totalErrors.toLocaleString()} logged events` : 'Loading telemetry',
      icon: Activity,
      tone: 'text-[#F1F5FA]',
      iconColor: 'text-[#16B9F4]',
      action: () => setActiveNav('error-logs'),
    },
    {
      label: 'Critical Errors',
      value: metrics ? metrics.criticalErrors.toLocaleString() : '—',
      sub: metrics && metrics.criticalErrors > 0 ? 'Critical log events' : 'No critical alerts',
      icon: ShieldAlert,
      tone: (metrics?.criticalErrors ?? 0) > 0 ? 'text-red-400' : 'text-emerald-400',
      iconColor: (metrics?.criticalErrors ?? 0) > 0 ? 'text-red-400' : 'text-emerald-400',
      action: () => setActiveNav('error-logs'),
    },
    {
      label: 'Active Incidents',
      value: metrics ? metrics.activeIncidents.toLocaleString() : '—',
      sub:
        metrics && metrics.pendingRepairs > 0
          ? `${metrics.pendingRepairs} pending approval`
          : 'Open investigations',
      icon: AlertTriangle,
      tone: (metrics?.activeIncidents ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-400',
      iconColor: (metrics?.activeIncidents ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-400',
      action: () => setActiveNav('hawkeye'),
    },
    {
      label: 'Successful Recoveries',
      value: metrics ? metrics.successfulRepairs.toLocaleString() : '—',
      sub:
        metrics && metrics.resolvedIncidents > 0
          ? `${metrics.resolvedIncidents} resolved total`
          : 'Verified repairs',
      icon: CheckCircle2,
      tone: 'text-emerald-400',
      iconColor: 'text-emerald-400',
      action: () => setActiveNav('fix-history'),
    },
  ];

  // Overall website status derived strictly from real metrics
  const websiteHealthSummary = useMemo(() => {
    if (metrics?.websiteUptimePct === null || metrics?.websiteUptimePct === undefined) {
      return {
        label: 'No telemetry connected',
        tone: 'text-slate-400',
        dot: 'bg-slate-500',
      };
    }
    if (metrics.websiteUptimePct >= 99.5 && (metrics.criticalErrors ?? 0) === 0) {
      return { label: 'Healthy', tone: 'text-emerald-400', dot: 'bg-emerald-400' };
    }
    if (metrics.websiteUptimePct >= 97) {
      return { label: 'Degraded', tone: 'text-amber-300', dot: 'bg-amber-400' };
    }
    return { label: 'Critical', tone: 'text-red-400', dot: 'bg-red-400' };
  }, [metrics]);

  const monitoringActive = settings?.monitoringActive ?? false;

  const agentOverviewList: Array<{
    id: AgentName;
    name: string;
    status: string;
    tone: string;
    dot: string;
    targetNav: NavSection;
    icon: React.ComponentType<{ className?: string }>;
  }> = useMemo(() => {
    const getRunStatus = (agentId: AgentName, fallback: string) => {
      const latest = activeAgents.find((a) => a.agent === agentId);
      if (latest?.status === 'RUNNING') {
        return { status: 'Running', tone: 'text-[#16B9F4]', dot: 'bg-[#16B9F4]' };
      }
      if (latest?.status === 'FAILED') {
        return { status: 'Error', tone: 'text-red-400', dot: 'bg-red-400' };
      }
      if (fallback === 'Paused') {
        return { status: 'Paused', tone: 'text-amber-300', dot: 'bg-amber-400' };
      }
      return { status: fallback, tone: 'text-emerald-400', dot: 'bg-emerald-400' };
    };

    const hawkeyeState =
      hawkeyeStatus?.runtimeStatus === 'RUNNING'
        ? { status: 'Running', tone: 'text-[#16B9F4]', dot: 'bg-[#16B9F4]' }
        : hawkeyeStatus?.enabled === false
          ? { status: 'Disabled', tone: 'text-amber-300', dot: 'bg-amber-400' }
          : { status: 'Ready', tone: 'text-emerald-400', dot: 'bg-emerald-400' };

    const learningState =
      learningDashboard?.enabled === false
        ? { status: 'Disabled', tone: 'text-amber-300', dot: 'bg-amber-400' }
        : {
            status: learningDashboard?.status ?? 'Active',
            tone: 'text-emerald-400',
            dot: 'bg-emerald-400',
          };

    return [
      {
        id: 'MONITORING_AGENT',
        name: 'Monitoring Agent',
        ...getRunStatus('MONITORING_AGENT', monitoringActive ? 'Active' : 'Paused'),
        targetNav: 'live-monitoring',
        icon: Radio,
      },
      {
        id: 'ERROR_DETECTION_AGENT',
        name: 'Error Detection Agent',
        ...getRunStatus('ERROR_DETECTION_AGENT', 'Ready'),
        targetNav: 'error-logs',
        icon: FileSearch,
      },
      {
        id: 'WEBSITE_CRASH_DETECTION_AGENT',
        name: 'Website Crash Detection',
        ...getRunStatus('WEBSITE_CRASH_DETECTION_AGENT', 'Ready'),
        targetNav: 'sentinel-ai',
        icon: Globe,
      },
      {
        id: 'HAWKEYE_AGENT',
        name: 'HAWKEYE',
        ...hawkeyeState,
        targetNav: 'hawkeye',
        icon: Crosshair,
      },
      {
        id: 'LEARNING_AGENT',
        name: 'Learning Agent',
        ...learningState,
        targetNav: 'learning-agent',
        icon: BrainCircuit,
      },
      {
        id: 'MALWARE_DETECTION_AGENT',
        name: 'Malware Detection',
        ...getRunStatus('MALWARE_DETECTION_AGENT', 'Ready'),
        targetNav: 'sentinel-ai',
        icon: ShieldAlert,
      },
      {
        id: 'SPAM_DETECTION_AGENT',
        name: 'Spam Detection',
        ...getRunStatus('SPAM_DETECTION_AGENT', 'Ready'),
        targetNav: 'sentinel-ai',
        icon: AlertOctagon,
      },
      {
        id: 'RECOVERY_VERIFICATION_AGENT',
        name: 'Recovery Verification',
        ...getRunStatus('RECOVERY_VERIFICATION_AGENT', 'Ready'),
        targetNav: 'hawkeye',
        icon: ShieldCheck,
      },
    ];
  }, [activeAgents, hawkeyeStatus, learningDashboard, monitoringActive]);

  const topFiveIncidents = recentIncidents.slice(0, 5);

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[#F1F5FA]">
              Reliability Overview
            </h1>
            <span className="text-[13px] font-medium text-[#94A3B8]">
              ·{' '}
              <span className={operatingMode === 'LIVE' ? 'text-emerald-400' : 'text-amber-300'}>
                {operatingMode === 'LIVE' ? 'Live Mode' : 'Demo Mode'}
              </span>
            </span>
          </div>
          <p className="text-[14px] sm:text-[15px] text-[#94A3B8]">
            Monitor website health, active incidents, and automated recovery operations.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveNav('error-logs')}
            className="btn-primary-tactile px-4 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap"
          >
            Ingest Logs
          </button>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            aria-label="Refresh overview metrics"
            className="btn-secondary-tactile inline-flex items-center justify-center w-10 h-10 rounded-[10px]"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Mode Empty State */}
      {operatingMode === 'LIVE' && (metrics?.totalErrors ?? 0) === 0 && !loading && (
        <div className="surface-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-[16px] font-semibold text-[#F1F5FA]">
              No live incidents recorded yet
            </h2>
            <p className="text-[14px] text-[#94A3B8]">
              Connected sources: {connectedSources}. Upload logs, send a webhook to{' '}
              <code className="font-mono text-[13px] text-[#16B9F4]">/api/webhooks/logs</code>, or
              configure integrations.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveNav('integrations')}
              className="btn-secondary-tactile px-4 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap"
            >
              Integrations
            </button>
            <button
              type="button"
              onClick={() => setActiveNav('error-logs')}
              className="btn-primary-tactile px-4 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap"
            >
              Upload Logs
            </button>
          </div>
        </div>
      )}

      {/* 4 Primary Metric Cards */}
      <section
        aria-label="Primary Reliability Metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5"
      >
        {primaryKpis.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={card.action}
              className="group surface-elevated p-5 sm:p-6 text-left hover:border-slate-700/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16B9F4]"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13.5px] font-medium text-[#94A3B8]">{card.label}</span>
                <Icon className={`w-[18px] h-[18px] shrink-0 ${card.iconColor}`} />
              </div>
              <div
                className={`mt-3.5 text-[30px] sm:text-[32px] font-semibold font-mono tabular-nums leading-none ${card.tone}`}
              >
                {card.value}
              </div>
              <div className="mt-3 flex items-center justify-between text-[13px] text-[#64748B]">
                <span className="truncate">{card.sub}</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-[#16B9F4] group-hover:translate-x-0.5 transition-all shrink-0" />
              </div>
            </button>
          );
        })}
      </section>

      {/* Website Health + Incident Trend Row */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Website Health Summary Card */}
        <div className="xl:col-span-5 surface-card p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold text-[#F1F5FA]">Website Health</h2>
                <p className="text-[13px] text-[#94A3B8] mt-0.5">
                  Availability and response latency
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-2 text-[13px] font-medium whitespace-nowrap ${websiteHealthSummary.tone}`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${websiteHealthSummary.dot}`}
                  aria-hidden="true"
                />
                {websiteHealthSummary.label}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-1">
              <div className="surface-inset p-4">
                <div className="text-[12.5px] text-[#94A3B8]">Availability</div>
                <div className="mt-1.5 text-[24px] font-semibold font-mono tabular-nums text-[#F1F5FA]">
                  {metrics?.websiteUptimePct !== null && metrics?.websiteUptimePct !== undefined
                    ? `${metrics.websiteUptimePct}%`
                    : '—'}
                </div>
              </div>
              <div className="surface-inset p-4">
                <div className="text-[12.5px] text-[#94A3B8]">Response Time</div>
                <div className="mt-1.5 text-[24px] font-semibold font-mono tabular-nums text-[#16B9F4]">
                  {metrics?.avgResponseTimeMs !== null && metrics?.avgResponseTimeMs !== undefined
                    ? `${metrics.avgResponseTimeMs} ms`
                    : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Clean compact latency visualization */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12.5px] text-[#64748B]">
              <span>Response latency trend</span>
              <button
                type="button"
                onClick={() => setActiveNav('live-monitoring')}
                className="text-[#16B9F4] hover:text-sky-300 font-medium"
              >
                Live telemetry
              </button>
            </div>
            <div className="h-36 w-full">
              {(charts?.websitePerformance.length ?? 0) > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={charts?.websitePerformance ?? []}
                    margin={{ top: 6, right: 6, left: -24, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="healthLatencyGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#16B9F4" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#16B9F4" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E2E47" vertical={false} />
                    <XAxis dataKey="time" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0D1524',
                        borderColor: '#263854',
                        borderRadius: '10px',
                        fontSize: '12.5px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="responseTimeMs"
                      name="Response (ms)"
                      stroke="#16B9F4"
                      strokeWidth={2}
                      fill="url(#healthLatencyGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-[13px] text-[#64748B] border border-dashed border-slate-800 rounded-[10px]">
                  No response latency snapshots yet
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Single Clean Incident Trend Chart */}
        <div className="xl:col-span-7 surface-card p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[18px] font-semibold text-[#F1F5FA]">Incident Trends</h2>
              <p className="text-[13px] text-[#94A3B8] mt-0.5">
                Critical, warning, and informational volume over time
              </p>
            </div>
            <div
              className="control-segment inline-flex items-center p-1 rounded-[10px]"
              role="group"
              aria-label="Incident trend timeframe"
            >
              {TREND_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTimeframe(opt.id)}
                  className={`px-3 h-7 text-[12.5px] font-medium rounded-[7px] transition-colors whitespace-nowrap ${
                    timeframe === opt.id
                      ? 'bg-[#17243A] text-[#F1F5FA] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                      : 'text-[#94A3B8] hover:text-[#F1F5FA]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            {(charts?.errorTrends.length ?? 0) > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={charts?.errorTrends ?? []}
                  margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2E47" vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tick={{ fill: '#94A3B8', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#94A3B8', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0D1524',
                      borderColor: '#263854',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      color: '#F1F5FA',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="critical"
                    name="Critical"
                    stroke="#F87171"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="warning"
                    name="Warning"
                    stroke="#FBBF24"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="informational"
                    name="Info"
                    stroke="#16B9F4"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-[14px] text-[#64748B] border border-dashed border-slate-800 rounded-[12px]">
                No incident trend data recorded in this timeframe.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Compact Recent Incidents Table (Max 5 Rows) */}
      <section className="surface-card overflow-hidden">
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-slate-800/75 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[18px] font-semibold text-[#F1F5FA]">Recent Incidents</h2>
            <p className="text-[13px] text-[#94A3B8] mt-0.5">
              Latest detected errors and recovery status
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('error-logs')}
            className="text-[13.5px] font-medium text-[#16B9F4] hover:text-sky-300 whitespace-nowrap"
          >
            View All
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[12.5px] font-medium text-[#94A3B8] bg-[#0D1524]">
                <th className="py-3 px-5 sm:px-6">Incident ID</th>
                <th className="py-3 px-5">Error Type</th>
                <th className="py-3 px-5">Severity</th>
                <th className="py-3 px-5">Status</th>
                <th className="py-3 px-5 sm:px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-[14px]">
              {topFiveIncidents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-6 text-center text-[#94A3B8]">
                    No incidents recorded in {operatingMode === 'DEMO' ? 'Demo' : 'Live'} mode.
                  </td>
                </tr>
              ) : (
                topFiveIncidents.map((inc) => (
                  <tr
                    key={inc.id}
                    onClick={() => navigateToIncident('hawkeye', inc.id)}
                    className="hover:bg-[#17243A]/65 transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 px-5 sm:px-6 font-mono text-[13px] text-[#16B9F4] whitespace-nowrap">
                      {inc.id}
                    </td>
                    <td className="py-3.5 px-5 max-w-md">
                      <div className="text-[#F1F5FA] font-medium truncate">{inc.errorType}</div>
                      <div className="text-[12.5px] text-[#94A3B8] truncate">{inc.service}</div>
                    </td>
                    <td className="py-3.5 px-5">
                      <SeverityLabel severity={inc.severity} />
                    </td>
                    <td className="py-3.5 px-5">
                      <IncidentStatusLabel status={inc.status} />
                    </td>
                    <td className="py-3.5 px-5 sm:px-6 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigateToIncident('hawkeye', inc.id);
                        }}
                        className="text-[13.5px] font-medium text-[#16B9F4] hover:text-sky-300"
                      >
                        Investigate
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Compact Agent Status Overview (All 8 Agents) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[18px] font-semibold text-[#F1F5FA]">Agent Status</h2>
            <p className="text-[13px] text-[#94A3B8] mt-0.5">
              Autonomous monitoring, detection, recovery, and learning agents
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('live-monitoring')}
            className="text-[13.5px] font-medium text-[#16B9F4] hover:text-sky-300 whitespace-nowrap"
          >
            Open Live Monitoring
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {agentOverviewList.map((agent) => {
            const Icon = agent.icon;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => setActiveNav(agent.targetNav)}
                className="surface-card px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#17243A] hover:border-slate-700/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16B9F4]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-[18px] h-[18px] shrink-0 ${
                      agent.id === 'LEARNING_AGENT' ? 'text-[#8B7CFF]' : 'text-[#16B9F4]'
                    }`}
                  />
                  <span className="text-[14px] font-medium text-[#F1F5FA] truncate">
                    {agent.name}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-[12.5px] font-medium shrink-0 ${agent.tone}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${agent.dot}`} aria-hidden="true" />
                  {agent.status}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
