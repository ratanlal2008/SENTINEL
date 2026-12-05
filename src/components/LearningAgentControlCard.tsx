import React, { useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  Database,
  Download,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { LearningAgentStatusState } from '../shared/types';

interface LearningAgentControlCardProps {
  onSelectIncidentForComparison?: (incidentId: string) => void;
}

const OUTCOME_COLORS: Record<string, string> = {
  Successful: '#10B981',
  'Partially Successful': '#F59E0B',
  Failed: '#EF4444',
  Inconclusive: '#64748B',
};

function statusTone(status: LearningAgentStatusState): string {
  switch (status) {
    case 'Active':
      return 'text-emerald-400';
    case 'Learning':
    case 'Analyzing History':
    case 'Generating Recommendations':
      return 'text-cyan-400';
    case 'Idle':
      return 'text-slate-300';
    case 'Disabled':
      return 'text-amber-400';
    case 'Error':
      return 'text-red-400';
  }
}

export const LearningAgentControlCard: React.FC<LearningAgentControlCardProps> = ({
  onSelectIncidentForComparison,
}) => {
  const {
    learningDashboard,
    refreshLearningDashboard,
    toggleLearningAgentEnabled,
    operatingMode,
    userRole,
    showToast,
  } = useSentinel();

  const [toggling, setToggling] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [activeSubView, setActiveSubView] = useState<'charts' | 'insights' | 'memory'>('charts');

  const enabled = learningDashboard?.enabled ?? true;
  const status: LearningAgentStatusState = learningDashboard?.status ?? (enabled ? 'Active' : 'Disabled');
  const metrics = learningDashboard?.metrics;
  const charts = learningDashboard?.charts;
  const recentMemory = learningDashboard?.recentMemory ?? [];
  const insights = learningDashboard?.insights ?? [];
  const backups = learningDashboard?.backups ?? [];

  const handleToggle = async () => {
    if (userRole === 'viewer') {
      showToast('error', 'Viewer role cannot enable or disable the Learning Agent.');
      return;
    }
    setToggling(true);
    try {
      await toggleLearningAgentEnabled(!enabled);
    } finally {
      setToggling(false);
    }
  };

  const handleBackup = async () => {
    if (userRole === 'viewer') {
      showToast('error', 'Viewer role cannot trigger SQLite backups.');
      return;
    }
    setBackingUp(true);
    try {
      const res = await sentinelApi.createLearningBackup(operatingMode);
      await refreshLearningDashboard();
      showToast(
        'success',
        `SQLite Operational Memory backup created (${res.backup.fileName}, ${Math.max(1, Math.round(res.backup.sizeBytes / 1024))} KB).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'SQLite backup failed.');
    } finally {
      setBackingUp(false);
    }
  };

  const metricItems = [
    {
      label: 'Total Historical Incidents',
      value: metrics ? String(metrics.totalHistoricalIncidents) : '0',
      sub: 'Persisted in SQLite',
      tone: 'text-slate-100',
    },
    {
      label: 'Similar Incidents Found',
      value: metrics ? String(metrics.similarIncidentsFound) : '0',
      sub: 'Indexed relationships',
      tone: 'text-sky-300',
    },
    {
      label: 'Successful Recovery Patterns',
      value: metrics ? String(metrics.successfulRecoveryPatterns) : '0',
      sub: 'Verified >= 50% rate',
      tone: 'text-emerald-400',
    },
    {
      label: 'Failed Recovery Patterns',
      value: metrics ? String(metrics.failedRecoveryPatterns) : '0',
      sub: 'Flagged for caution',
      tone: 'text-red-400',
    },
    {
      label: 'Repeated Root Causes',
      value: metrics ? String(metrics.repeatedRootCauses) : '0',
      sub: 'Observed >= 2 times',
      tone: 'text-amber-300',
    },
    {
      label: 'Recovery Success Rate',
      value:
        metrics && metrics.recoverySuccessRatePct !== null
          ? `${metrics.recoverySuccessRatePct}%`
          : '—',
      sub:
        metrics && metrics.recoverySampleSize > 0
          ? `n = ${metrics.recoverySampleSize} verified attempt${metrics.recoverySampleSize === 1 ? '' : 's'}${metrics.recoverySampleSize < 3 ? ' (small sample)' : ''}`
          : 'No verified outcomes yet',
      tone:
        metrics && metrics.recoverySuccessRatePct !== null
          ? metrics.recoverySuccessRatePct >= 70
            ? 'text-emerald-400'
            : metrics.recoverySuccessRatePct >= 40
              ? 'text-amber-300'
              : 'text-red-400'
          : 'text-slate-400',
    },
    {
      label: 'Recommendations Generated',
      value: metrics ? String(metrics.recommendationsGenerated) : '0',
      sub: 'Delivered to HAWKEYE',
      tone: 'text-cyan-300',
    },
    {
      label: 'Historical Incidents Analyzed',
      value: metrics ? String(metrics.historicalIncidentsAnalyzed) : '0',
      sub: 'Comparisons evaluated',
      tone: 'text-indigo-300',
    },
  ];

  const hasOutcomeData = (charts?.recoveryOutcomes ?? []).some((o) => o.count > 0);

  return (
    <div
      data-agent-id="LEARNING_AGENT"
      data-testid="learning-agent-card"
      className="md:col-span-2 xl:col-span-3 bg-[#090F1D] border border-slate-700/90 rounded-lg overflow-hidden"
    >
      {/* Top Header & Operational Controls */}
      <div className="px-5 py-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <BrainCircuit className="w-5 h-5 text-cyan-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-100 tracking-tight">
              LEARNING AGENT – Adaptive Intelligence Engine
            </h3>
            <span className="font-mono text-[11px] text-slate-400">
              SQLite Operational Memory (WAL)
            </span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed max-w-4xl">
            Continuously studies verified incident history in SQLite, compares new incidents against past recovery outcomes, warns HAWKEYE away from failed patterns, and delivers evidence-based recovery recommendations. Never executes repairs independently.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
              Agent Status
            </div>
            <div
              data-testid="learning-agent-status"
              className={`font-mono text-xs font-semibold ${statusTone(status)}`}
            >
              {status}
            </div>
          </div>

          <button
            type="button"
            data-testid="learning-backup-btn"
            onClick={handleBackup}
            disabled={backingUp || userRole === 'viewer'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-md transition-colors disabled:opacity-45"
            title="Create verified SQLite database backup"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{backingUp ? 'Backing Up...' : 'SQLite Backup'}</span>
          </button>

          <button
            type="button"
            onClick={() => refreshLearningDashboard()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-md transition-colors"
            title="Refresh SQLite metrics"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={enabled ? 'Disable Learning Agent' : 'Enable Learning Agent'}
            data-testid="learning-agent-toggle"
            onClick={handleToggle}
            disabled={toggling || userRole === 'viewer'}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md border transition-colors disabled:opacity-45 ${
              enabled
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300 hover:bg-emerald-900/60'
                : 'bg-amber-950/60 border-amber-500/40 text-amber-300 hover:bg-amber-900/60'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${enabled ? 'bg-emerald-400' : 'bg-amber-400'}`}
            />
            <span>{toggling ? 'Updating...' : enabled ? 'Enabled' : 'Disabled'}</span>
          </button>
        </div>
      </div>

      {/* Activity & Disabled Notice Bar */}
      <div className="px-5 py-2.5 bg-[#0B1222] border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-slate-300 min-w-0">
          {enabled ? (
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          )}
          <span className="truncate">
            {learningDashboard?.currentActivity ??
              'Initializing SQLite Operational Memory connection...'}
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500 shrink-0">
          Retrieval-based Operational Memory · Mode: {operatingMode} · Backups: {backups.length}
        </span>
      </div>

      {!enabled && (
        <div
          data-testid="learning-disabled-banner"
          className="mx-5 mt-4 px-4 py-3 rounded-md bg-amber-950/35 border border-amber-500/35 text-xs text-amber-200 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Adaptive Recommendations Paused:</span> The Learning Agent is disabled. Existing SQLite historical incident records remain safely preserved, and HAWKEYE continues operating normally using current diagnostic evidence.
          </div>
        </div>
      )}

      {/* 8 Real SQLite Metric Cards */}
      <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
        {metricItems.map((m) => (
          <div
            key={m.label}
            className="bg-[#0F172A] border border-slate-800 rounded-md p-3.5 flex flex-col justify-between"
          >
            <div className="text-[11px] text-slate-400 font-medium leading-snug">{m.label}</div>
            <div className={`mt-2 text-xl font-bold font-mono tabular-nums ${m.tone}`}>
              {m.value}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 truncate" title={m.sub}>
              {m.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Sub-navigation: Analytics Charts | Learning Insights | Operational Memory Table */}
      <div className="px-5 border-t border-b border-slate-800 bg-[#0B1222] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'charts', label: 'Analytics Charts (5)' },
              { id: 'insights', label: `Learning Insights (${insights.length})` },
              { id: 'memory', label: `SQLite Operational Memory (${recentMemory.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubView(tab.id)}
              className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                activeSubView === tab.id
                  ? 'border-cyan-400 text-cyan-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-slate-500 font-mono py-2">
          All metrics derived strictly from SQLite records
        </span>
      </div>

      {/* TAB A: 5 Interactive Recharts Analytics Charts */}
      {activeSubView === 'charts' && (
        <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Chart 1: Incident Trends */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-md p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-200">1. Incident Trends</h4>
                <p className="text-[11px] text-slate-500">
                  Recorded incidents and verified recovery outcomes over time
                </p>
              </div>
              <TrendingUp className="w-4 h-4 text-sky-400" />
            </div>
            {(charts?.incidentTrends ?? []).length === 0 ? (
              <EmptyChartMessage message="No incidents stored in SQLite for this mode yet." />
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts?.incidentTrends ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090F1D',
                        borderColor: '#334155',
                        fontSize: '12px',
                        color: '#E2E8F0',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Area
                      type="monotone"
                      dataKey="total"
                      name="Total"
                      stroke="#38BDF8"
                      strokeWidth={2}
                      fill="#38BDF8"
                      fillOpacity={0.22}
                      dot={{ r: 4, fill: '#38BDF8', strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="successful"
                      name="Successful"
                      stroke="#10B981"
                      strokeWidth={2}
                      fill="#10B981"
                      fillOpacity={0.22}
                      dot={{ r: 4, fill: '#10B981', strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="failed"
                      name="Failed"
                      stroke="#EF4444"
                      strokeWidth={2}
                      fill="#EF4444"
                      fillOpacity={0.18}
                      dot={{ r: 4, fill: '#EF4444', strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Chart 2: Recovery Success vs Failure */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-md p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-200">
                  2. Recovery Success vs Failure
                </h4>
                <p className="text-[11px] text-slate-500">
                  Verified recovery outcomes from real before/after health checks
                </p>
              </div>
              <Database className="w-4 h-4 text-emerald-400" />
            </div>
            {!hasOutcomeData ? (
              <EmptyChartMessage message="No verified recovery outcomes recorded yet." />
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts?.recoveryOutcomes ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="outcome" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090F1D',
                        borderColor: '#334155',
                        fontSize: '12px',
                        color: '#E2E8F0',
                      }}
                    />
                    <Bar
                      dataKey="count"
                      name="Verified Attempts"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={48}
                      isAnimationActive={false}
                    >
                      {(charts?.recoveryOutcomes ?? []).map((entry) => (
                        <Cell
                          key={entry.outcome}
                          fill={OUTCOME_COLORS[entry.outcome] ?? '#38BDF8'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Chart 3: Repeated Root Causes */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-md p-4">
            <div className="mb-3">
              <h4 className="text-xs font-semibold text-slate-200">3. Repeated Root Causes</h4>
              <p className="text-[11px] text-slate-500">
                Most frequently observed root causes in SQLite incident memory
              </p>
            </div>
            {(charts?.repeatedRootCauses ?? []).length === 0 ? (
              <EmptyChartMessage message="No root causes recorded in operational memory yet." />
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={charts?.repeatedRootCauses ?? []}
                    layout="vertical"
                    margin={{ left: 4, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis type="number" allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="rootCause"
                      width={165}
                      tickFormatter={(v: string) => (v.length > 26 ? `${v.slice(0, 24)}…` : v)}
                      tick={{ fill: '#CBD5E1', fontSize: 11 }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090F1D',
                        borderColor: '#334155',
                        fontSize: '12px',
                        color: '#E2E8F0',
                      }}
                    />
                    <Bar
                      dataKey="count"
                      name="Incidents"
                      fill="#F59E0B"
                      radius={[0, 4, 4, 0]}
                      barSize={18}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Chart 4: Recovery Effectiveness */}
          <div className="bg-[#0F172A] border border-slate-800 rounded-md p-4">
            <div className="mb-3">
              <h4 className="text-xs font-semibold text-slate-200">4. Recovery Effectiveness</h4>
              <p className="text-[11px] text-slate-500">
                Verified success rate (%) per recovery method across recorded attempts
              </p>
            </div>
            {(charts?.recoveryEffectiveness ?? []).length === 0 ? (
              <EmptyChartMessage message="Record verified recovery outcomes to populate effectiveness comparisons." />
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={charts?.recoveryEffectiveness ?? []}
                    layout="vertical"
                    margin={{ left: 4, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      type="number"
                      domain={[0, 100]}
                      unit="%"
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                    />
                    <YAxis
                      type="category"
                      dataKey="method"
                      width={165}
                      tickFormatter={(v: string) => (v.length > 26 ? `${v.slice(0, 24)}…` : v)}
                      tick={{ fill: '#CBD5E1', fontSize: 11 }}
                    />
                    <Tooltip
                      formatter={(val, _name, item) => {
                        const payload = item?.payload as { attempts?: number } | undefined;
                        return [`${val ?? 0}% (n=${payload?.attempts ?? 0})`, 'Success Rate'];
                      }}
                      contentStyle={{
                        backgroundColor: '#090F1D',
                        borderColor: '#334155',
                        fontSize: '12px',
                        color: '#E2E8F0',
                      }}
                    />
                    <Bar
                      dataKey="successRatePct"
                      name="Success Rate %"
                      fill="#06B6D4"
                      radius={[0, 4, 4, 0]}
                      barSize={18}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Chart 5: Incident Pattern Analysis (Full Width) */}
          <div className="lg:col-span-2 bg-[#0F172A] border border-slate-800 rounded-md p-4">
            <div className="mb-3">
              <h4 className="text-xs font-semibold text-slate-200">
                5. Incident Pattern Analysis
              </h4>
              <p className="text-[11px] text-slate-500">
                Total occurrences vs. repeated occurrences vs. verified resolutions grouped by incident type
              </p>
            </div>
            {(charts?.incidentPatterns ?? []).length === 0 ? (
              <EmptyChartMessage message="No incident type patterns recorded in SQLite yet." />
            ) : (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts?.incidentPatterns ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="incidentType" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090F1D',
                        borderColor: '#334155',
                        fontSize: '12px',
                        color: '#E2E8F0',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="count"
                      name="Total"
                      fill="#38BDF8"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="repeatedCount"
                      name="Repeated"
                      fill="#F59E0B"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="resolvedCount"
                      name="Verified Resolved"
                      fill="#10B981"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB B: Derived Learning Insights */}
      {activeSubView === 'insights' && (
        <div className="p-5 space-y-3">
          {insights.length === 0 ? (
            <div className="text-xs text-slate-400 bg-[#0F172A] border border-slate-800 rounded-md p-6 text-center">
              No recurring patterns or verified recovery insights derived yet. As HAWKEYE resolves incidents and records verified recovery outcomes, SQLite insights appear here automatically.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {insights.map((ins) => (
                <div
                  key={ins.insightKey}
                  className="bg-[#0F172A] border border-slate-800 rounded-md p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-mono text-[10px] font-semibold uppercase ${
                        ins.insightType === 'SUCCESSFUL_RECOVERY_PATTERN'
                          ? 'text-emerald-400'
                          : ins.insightType === 'FAILED_RECOVERY_WARNING'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {ins.insightType.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      n = {ins.sampleSize}
                      {ins.successRatePct !== null ? ` · ${ins.successRatePct}%` : ''}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-slate-100">{ins.title}</div>
                  <p className="text-xs text-slate-300 leading-relaxed">{ins.summary}</p>
                  <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-800/80">
                    {ins.confidenceNote}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB C: SQLite Operational Memory Records Table */}
      {activeSubView === 'memory' && (
        <div className="p-5 overflow-x-auto">
          {recentMemory.length === 0 ? (
            <div className="text-xs text-slate-400 bg-[#0F172A] border border-slate-800 rounded-md p-6 text-center">
              No incidents recorded in SQLite Operational Memory for {operatingMode} mode yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400 uppercase">
                  <th className="py-2 pr-3 font-medium">Incident ID</th>
                  <th className="py-2 pr-3 font-medium">Type & Service</th>
                  <th className="py-2 pr-3 font-medium">Root Cause</th>
                  <th className="py-2 pr-3 font-medium">Recovery Action</th>
                  <th className="py-2 pr-3 font-medium">Outcome</th>
                  <th className="py-2 pr-3 font-medium text-right">CPU / Mem</th>
                  <th className="py-2 font-medium text-right">Compare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {recentMemory.slice(0, 20).map((row) => (
                  <tr key={row.incidentId} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3 font-mono text-sky-300 whitespace-nowrap">
                      {row.incidentId}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="text-slate-200 font-medium">{row.incidentType}</div>
                      <div className="text-[11px] text-slate-500 font-mono truncate max-w-[180px]">
                        {row.serviceIdentifier}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300 max-w-[240px] truncate" title={row.identifiedRootCause ?? ''}>
                      {row.identifiedRootCause ?? 'Pending RCA'}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300 max-w-[200px] truncate" title={row.recoveryActionPerformed ?? ''}>
                      {row.recoveryActionPerformed ?? '—'}
                    </td>
                    <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                      <span
                        className={
                          row.recoveryOutcome === 'SUCCESSFUL'
                            ? 'text-emerald-400'
                            : row.recoveryOutcome === 'FAILED'
                              ? 'text-red-400'
                              : row.recoveryOutcome === 'PARTIALLY_SUCCESSFUL'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                        }
                      >
                        {row.recoveryOutcome}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-400 text-right tabular-nums whitespace-nowrap">
                      {row.cpuUsage !== null ? `${row.cpuUsage}%` : '—'} /{' '}
                      {row.memoryUsage !== null ? `${row.memoryUsage}%` : '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {onSelectIncidentForComparison && (
                        <button
                          type="button"
                          onClick={() => onSelectIncidentForComparison(row.incidentId)}
                          className="text-sky-400 hover:text-sky-300 font-medium"
                        >
                          Inspect
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};

const EmptyChartMessage: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-52 flex items-center justify-center text-xs text-slate-500 text-center px-4 border border-dashed border-slate-800 rounded-md">
    {message}
  </div>
);
