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
  Successful: '#22C55E',
  'Partially Successful': '#F97316',
  Failed: '#EF4444',
  Inconclusive: '#8A8A8A',
};

function statusTone(status: LearningAgentStatusState): string {
  switch (status) {
    case 'Active':
      return 'text-[#22C55E]';
    case 'Learning':
    case 'Analyzing History':
    case 'Generating Recommendations':
      return 'text-[#F97316]';
    case 'Idle':
      return 'text-[#B3B3B3]';
    case 'Disabled':
      return 'text-[#F97316]';
    case 'Error':
      return 'text-[#EF4444]';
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
      tone: 'text-[#F5F5F5]',
    },
    {
      label: 'Similar Incidents Found',
      value: metrics ? String(metrics.similarIncidentsFound) : '0',
      sub: 'Indexed relationships',
      tone: 'text-[#F97316]',
    },
    {
      label: 'Successful Recovery Patterns',
      value: metrics ? String(metrics.successfulRecoveryPatterns) : '0',
      sub: 'Verified >= 50% rate',
      tone: 'text-[#22C55E]',
    },
    {
      label: 'Failed Recovery Patterns',
      value: metrics ? String(metrics.failedRecoveryPatterns) : '0',
      sub: 'Flagged for caution',
      tone: 'text-[#EF4444]',
    },
    {
      label: 'Repeated Root Causes',
      value: metrics ? String(metrics.repeatedRootCauses) : '0',
      sub: 'Observed >= 2 times',
      tone: 'text-[#F97316]',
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
            ? 'text-[#22C55E]'
            : metrics.recoverySuccessRatePct >= 40
              ? 'text-[#F97316]'
              : 'text-[#EF4444]'
          : 'text-[#B3B3B3]',
    },
    {
      label: 'Recommendations Generated',
      value: metrics ? String(metrics.recommendationsGenerated) : '0',
      sub: 'Delivered to HAWKEYE',
      tone: 'text-[#F97316]',
    },
    {
      label: 'Historical Incidents Analyzed',
      value: metrics ? String(metrics.historicalIncidentsAnalyzed) : '0',
      sub: 'Comparisons evaluated',
      tone: 'text-[#3B82F6]',
    },
  ];

  const hasOutcomeData = (charts?.recoveryOutcomes ?? []).some((o) => o.count > 0);

  return (
    <div
      data-agent-id="LEARNING_AGENT"
      data-testid="learning-agent-card"
      className="md:col-span-2 xl:col-span-3 bg-[#111111] border border-[#383838] rounded-lg overflow-hidden"
    >
      {/* Top Header & Operational Controls */}
      <div className="px-5 py-4 border-b border-[#383838] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <BrainCircuit className="w-5 h-5 text-[#F97316] shrink-0" />
            <h3 className="text-sm font-bold text-[#F5F5F5] tracking-tight">
              LEARNING AGENT – Adaptive Intelligence Engine
            </h3>
            <span className="font-mono text-[11px] text-[#B3B3B3]">
              SQLite Operational Memory (WAL)
            </span>
          </div>
          <p className="text-xs text-[#B3B3B3] leading-relaxed max-w-4xl">
            Continuously studies verified incident history in SQLite, compares new incidents against past recovery outcomes, warns HAWKEYE away from failed patterns, and delivers evidence-based recovery recommendations. Never executes repairs independently.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-[#8A8A8A] font-semibold">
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#292929] hover:bg-[#383838] text-[#F5F5F5] border border-[#383838] rounded-md transition-colors disabled:opacity-45"
            title="Create verified SQLite database backup"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{backingUp ? 'Backing Up...' : 'SQLite Backup'}</span>
          </button>

          <button
            type="button"
            onClick={() => refreshLearningDashboard()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#292929] hover:bg-[#383838] text-[#B3B3B3] border border-[#383838] rounded-md transition-colors"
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
                ? 'bg-[#22C55E]/12 border-[#22C55E]/40 text-[#22C55E] hover:bg-[#22C55E]/20'
                : 'bg-[#F97316]/12 border-[#F97316]/40 text-[#F97316] hover:bg-[#F97316]/20'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${enabled ? 'bg-[#22C55E]' : 'bg-[#F97316]'}`}
            />
            <span>{toggling ? 'Updating...' : enabled ? 'Enabled' : 'Disabled'}</span>
          </button>
        </div>
      </div>

      {/* Activity & Disabled Notice Bar */}
      <div className="px-5 py-2.5 bg-[#1A1A1A] border-b border-[#383838] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#B3B3B3] min-w-0">
          {enabled ? (
            <ShieldCheck className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
          )}
          <span className="truncate">
            {learningDashboard?.currentActivity ??
              'Initializing SQLite Operational Memory connection...'}
          </span>
        </div>
        <span className="font-mono text-[11px] text-[#8A8A8A] shrink-0">
          Retrieval-based Operational Memory · Mode: {operatingMode} · Backups: {backups.length}
        </span>
      </div>

      {!enabled && (
        <div
          data-testid="learning-disabled-banner"
          className="mx-5 mt-4 px-4 py-3 rounded-md bg-[#F97316]/12 border border-[#F97316]/35 text-xs text-[#F97316] flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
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
            className="bg-[#1C1C1C] border border-[#383838] rounded-md p-3.5 flex flex-col justify-between"
          >
            <div className="text-[11px] text-[#B3B3B3] font-medium leading-snug">{m.label}</div>
            <div className={`mt-2 text-xl font-bold font-mono tabular-nums ${m.tone}`}>
              {m.value}
            </div>
            <div className="mt-1 text-[11px] text-[#8A8A8A] truncate" title={m.sub}>
              {m.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Sub-navigation: Analytics Charts | Learning Insights | Operational Memory Table */}
      <div className="px-5 border-t border-b border-[#383838] bg-[#1A1A1A] flex flex-wrap items-center justify-between gap-2">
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
                  ? 'border-[#F97316] text-[#F97316]'
                  : 'border-transparent text-[#B3B3B3] hover:text-[#F5F5F5]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#8A8A8A] font-mono py-2">
          All metrics derived strictly from SQLite records
        </span>
      </div>

      {/* TAB A: 5 Interactive Recharts Analytics Charts */}
      {activeSubView === 'charts' && (
        <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Chart 1: Incident Trends */}
          <div className="bg-[#1C1C1C] border border-[#383838] rounded-md p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-xs font-semibold text-[#F5F5F5]">1. Incident Trends</h4>
                <p className="text-[11px] text-[#8A8A8A]">
                  Recorded incidents and verified recovery outcomes over time
                </p>
              </div>
              <TrendingUp className="w-4 h-4 text-[#F97316]" />
            </div>
            {(charts?.incidentTrends ?? []).length === 0 ? (
              <EmptyChartMessage message="No incidents stored in SQLite for this mode yet." />
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts?.incidentTrends ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#292929" />
                    <XAxis dataKey="date" tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111111',
                        borderColor: '#383838',
                        fontSize: '12px',
                        color: '#F5F5F5',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Area
                      type="monotone"
                      dataKey="total"
                      name="Total"
                      stroke="#F97316"
                      strokeWidth={2}
                      fill="#F97316"
                      fillOpacity={0.22}
                      dot={{ r: 4, fill: '#F97316', strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="successful"
                      name="Successful"
                      stroke="#22C55E"
                      strokeWidth={2}
                      fill="#22C55E"
                      fillOpacity={0.22}
                      dot={{ r: 4, fill: '#22C55E', strokeWidth: 0 }}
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
          <div className="bg-[#1C1C1C] border border-[#383838] rounded-md p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-xs font-semibold text-[#F5F5F5]">
                  2. Recovery Success vs Failure
                </h4>
                <p className="text-[11px] text-[#8A8A8A]">
                  Verified recovery outcomes from real before/after health checks
                </p>
              </div>
              <Database className="w-4 h-4 text-[#22C55E]" />
            </div>
            {!hasOutcomeData ? (
              <EmptyChartMessage message="No verified recovery outcomes recorded yet." />
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts?.recoveryOutcomes ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#292929" />
                    <XAxis dataKey="outcome" tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111111',
                        borderColor: '#383838',
                        fontSize: '12px',
                        color: '#F5F5F5',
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
                          fill={OUTCOME_COLORS[entry.outcome] ?? '#F97316'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Chart 3: Repeated Root Causes */}
          <div className="bg-[#1C1C1C] border border-[#383838] rounded-md p-4">
            <div className="mb-3">
              <h4 className="text-xs font-semibold text-[#F5F5F5]">3. Repeated Root Causes</h4>
              <p className="text-[11px] text-[#8A8A8A]">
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
                    <CartesianGrid strokeDasharray="3 3" stroke="#292929" />
                    <XAxis type="number" allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="rootCause"
                      width={165}
                      tickFormatter={(v: string) => (v.length > 26 ? `${v.slice(0, 24)}…` : v)}
                      tick={{ fill: '#D4D4D4', fontSize: 11 }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111111',
                        borderColor: '#383838',
                        fontSize: '12px',
                        color: '#F5F5F5',
                      }}
                    />
                    <Bar
                      dataKey="count"
                      name="Incidents"
                      fill="#F97316"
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
          <div className="bg-[#1C1C1C] border border-[#383838] rounded-md p-4">
            <div className="mb-3">
              <h4 className="text-xs font-semibold text-[#F5F5F5]">4. Recovery Effectiveness</h4>
              <p className="text-[11px] text-[#8A8A8A]">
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
                    <CartesianGrid strokeDasharray="3 3" stroke="#292929" />
                    <XAxis
                      type="number"
                      domain={[0, 100]}
                      unit="%"
                      tick={{ fill: '#B3B3B3', fontSize: 11 }}
                    />
                    <YAxis
                      type="category"
                      dataKey="method"
                      width={165}
                      tickFormatter={(v: string) => (v.length > 26 ? `${v.slice(0, 24)}…` : v)}
                      tick={{ fill: '#D4D4D4', fontSize: 11 }}
                    />
                    <Tooltip
                      formatter={(val, _name, item) => {
                        const payload = item?.payload as { attempts?: number } | undefined;
                        return [`${val ?? 0}% (n=${payload?.attempts ?? 0})`, 'Success Rate'];
                      }}
                      contentStyle={{
                        backgroundColor: '#111111',
                        borderColor: '#383838',
                        fontSize: '12px',
                        color: '#F5F5F5',
                      }}
                    />
                    <Bar
                      dataKey="successRatePct"
                      name="Success Rate %"
                      fill="#F97316"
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
          <div className="lg:col-span-2 bg-[#1C1C1C] border border-[#383838] rounded-md p-4">
            <div className="mb-3">
              <h4 className="text-xs font-semibold text-[#F5F5F5]">
                5. Incident Pattern Analysis
              </h4>
              <p className="text-[11px] text-[#8A8A8A]">
                Total occurrences vs. repeated occurrences vs. verified resolutions grouped by incident type
              </p>
            </div>
            {(charts?.incidentPatterns ?? []).length === 0 ? (
              <EmptyChartMessage message="No incident type patterns recorded in SQLite yet." />
            ) : (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts?.incidentPatterns ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#292929" />
                    <XAxis dataKey="incidentType" tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111111',
                        borderColor: '#383838',
                        fontSize: '12px',
                        color: '#F5F5F5',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="count"
                      name="Total"
                      fill="#F97316"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="repeatedCount"
                      name="Repeated"
                      fill="#F97316"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="resolvedCount"
                      name="Verified Resolved"
                      fill="#22C55E"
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
            <div className="text-xs text-[#B3B3B3] bg-[#1C1C1C] border border-[#383838] rounded-md p-6 text-center">
              No recurring patterns or verified recovery insights derived yet. As HAWKEYE resolves incidents and records verified recovery outcomes, SQLite insights appear here automatically.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {insights.map((ins) => (
                <div
                  key={ins.insightKey}
                  className="bg-[#1C1C1C] border border-[#383838] rounded-md p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-mono text-[10px] font-semibold uppercase ${
                        ins.insightType === 'SUCCESSFUL_RECOVERY_PATTERN'
                          ? 'text-[#22C55E]'
                          : ins.insightType === 'FAILED_RECOVERY_WARNING'
                            ? 'text-[#EF4444]'
                            : 'text-[#F97316]'
                      }`}
                    >
                      {ins.insightType.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[11px] text-[#B3B3B3] tabular-nums">
                      n = {ins.sampleSize}
                      {ins.successRatePct !== null ? ` · ${ins.successRatePct}%` : ''}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#F5F5F5]">{ins.title}</div>
                  <p className="text-xs text-[#B3B3B3] leading-relaxed">{ins.summary}</p>
                  <div className="text-[11px] text-[#8A8A8A] pt-1 border-t border-[#383838]">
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
            <div className="text-xs text-[#B3B3B3] bg-[#1C1C1C] border border-[#383838] rounded-md p-6 text-center">
              No incidents recorded in SQLite Operational Memory for {operatingMode} mode yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#383838] text-[11px] text-[#B3B3B3] uppercase">
                  <th className="py-2 pr-3 font-medium">Incident ID</th>
                  <th className="py-2 pr-3 font-medium">Type & Service</th>
                  <th className="py-2 pr-3 font-medium">Root Cause</th>
                  <th className="py-2 pr-3 font-medium">Recovery Action</th>
                  <th className="py-2 pr-3 font-medium">Outcome</th>
                  <th className="py-2 pr-3 font-medium text-right">CPU / Mem</th>
                  <th className="py-2 font-medium text-right">Compare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#383838]">
                {recentMemory.slice(0, 20).map((row) => (
                  <tr key={row.incidentId} className="hover:bg-[#292929]/30">
                    <td className="py-2.5 pr-3 font-mono text-[#F97316] whitespace-nowrap">
                      {row.incidentId}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="text-[#F5F5F5] font-medium">{row.incidentType}</div>
                      <div className="text-[11px] text-[#8A8A8A] font-mono truncate max-w-[180px]">
                        {row.serviceIdentifier}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-[#B3B3B3] max-w-[240px] truncate" title={row.identifiedRootCause ?? ''}>
                      {row.identifiedRootCause ?? 'Pending RCA'}
                    </td>
                    <td className="py-2.5 pr-3 text-[#B3B3B3] max-w-[200px] truncate" title={row.recoveryActionPerformed ?? ''}>
                      {row.recoveryActionPerformed ?? '—'}
                    </td>
                    <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                      <span
                        className={
                          row.recoveryOutcome === 'SUCCESSFUL'
                            ? 'text-[#22C55E]'
                            : row.recoveryOutcome === 'FAILED'
                              ? 'text-[#EF4444]'
                              : row.recoveryOutcome === 'PARTIALLY_SUCCESSFUL'
                                ? 'text-[#F97316]'
                                : 'text-[#B3B3B3]'
                        }
                      >
                        {row.recoveryOutcome}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[#B3B3B3] text-right tabular-nums whitespace-nowrap">
                      {row.cpuUsage !== null ? `${row.cpuUsage}%` : '—'} /{' '}
                      {row.memoryUsage !== null ? `${row.memoryUsage}%` : '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {onSelectIncidentForComparison && (
                        <button
                          type="button"
                          onClick={() => onSelectIncidentForComparison(row.incidentId)}
                          className="text-[#F97316] hover:text-[#FB923C] font-medium"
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
  <div className="h-52 flex items-center justify-center text-xs text-[#8A8A8A] text-center px-4 border border-dashed border-[#383838] rounded-md">
    {message}
  </div>
);
