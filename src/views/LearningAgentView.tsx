import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  ChevronDown,
  ChevronUp,
  Download,
  RefreshCw,
  Search,
  Sparkles,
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
import { HistoricalIncidentComparison } from '../components/HistoricalIncidentComparison';
import type { LearningAgentStatusState } from '../shared/types';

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

export const LearningAgentView: React.FC = () => {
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
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [showMoreCharts, setShowMoreCharts] = useState(false);

  const enabled = learningDashboard?.enabled ?? true;
  const status: LearningAgentStatusState =
    learningDashboard?.status ?? (enabled ? 'Active' : 'Disabled');
  const metrics = learningDashboard?.metrics;
  const charts = learningDashboard?.charts;
  const recentMemory = learningDashboard?.recentMemory ?? [];
  const insights = learningDashboard?.insights ?? [];
  const backups = learningDashboard?.backups ?? [];

  const filteredMemory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return recentMemory;
    return recentMemory.filter(
      (row) =>
        row.incidentId.toLowerCase().includes(q) ||
        row.incidentType.toLowerCase().includes(q) ||
        (row.identifiedRootCause ?? '').toLowerCase().includes(q) ||
        (row.recoveryActionPerformed ?? '').toLowerCase().includes(q) ||
        row.serviceIdentifier.toLowerCase().includes(q)
    );
  }, [recentMemory, searchQuery]);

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
        `SQLite Operational Memory backup saved (${res.backup.fileName}, ${Math.max(
          1,
          Math.round(res.backup.sizeBytes / 1024)
        )} KB).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'SQLite backup failed.');
    } finally {
      setBackingUp(false);
    }
  };

  const effectivenessChartData = useMemo(() => {
    return (charts?.recoveryEffectiveness ?? []).map((item) => {
      const successes = Math.round((item.successRatePct / 100) * item.attempts);
      const failures = Math.max(0, item.attempts - successes);
      return {
        method: item.method,
        shortMethod: item.method.length > 26 ? `${item.method.slice(0, 24)}…` : item.method,
        successes,
        failures,
        successRatePct: item.successRatePct,
        attempts: item.attempts,
      };
    });
  }, [charts?.recoveryEffectiveness]);

  const activeComparisonId = selectedIncidentId ?? filteredMemory[0]?.incidentId ?? null;

  const keyMetrics = [
    {
      label: 'Historical Incidents',
      value: metrics ? String(metrics.totalHistoricalIncidents) : '0',
      sub: 'Stored in SQLite',
      tone: 'text-[#F5F5F5]',
    },
    {
      label: 'Similar Incidents Found',
      value: metrics ? String(metrics.similarIncidentsFound) : '0',
      sub: 'Indexed matches',
      tone: 'text-[#F97316]',
    },
    {
      label: 'Successful Patterns',
      value: metrics ? String(metrics.successfulRecoveryPatterns) : '0',
      sub: 'Verified recovery methods',
      tone: 'text-[#22C55E]',
    },
    {
      label: 'Failed Patterns',
      value: metrics ? String(metrics.failedRecoveryPatterns) : '0',
      sub: 'Flagged for caution',
      tone: 'text-[#EF4444]',
    },
    {
      label: 'Recovery Success Rate',
      value:
        metrics && metrics.recoverySuccessRatePct !== null
          ? `${metrics.recoverySuccessRatePct}%`
          : '—',
      sub:
        metrics && metrics.recoverySampleSize > 0
          ? `n = ${metrics.recoverySampleSize} verified attempt${metrics.recoverySampleSize === 1 ? '' : 's'}`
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
  ];

  const hasOutcomeData = (charts?.recoveryOutcomes ?? []).some((o) => o.count > 0);

  return (
    <div className="space-y-8" data-testid="learning-agent-page">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[#F5F5F5]">
              Learning Agent
            </h1>
            <span
              data-testid="learning-agent-status"
              className={`inline-flex items-center gap-2 text-[13px] font-medium ${statusTone(status)}`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  enabled ? 'bg-[#22C55E]' : 'bg-[#F97316]'
                }`}
                aria-hidden="true"
              />
              {status}
            </span>
          </div>
          <p className="text-[14px] sm:text-[15px] text-[#B3B3B3] max-w-2xl">
            Learns continuously from verified SQLite incident history to guide HAWKEYE with evidence-based recovery recommendations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-3 px-3.5 h-10 rounded-[10px] bg-[#292929] border border-[#383838]">
            <span className="text-[13px] font-medium text-[#B3B3B3] whitespace-nowrap">
              {enabled ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={enabled ? 'Disable Learning Agent' : 'Enable Learning Agent'}
              data-testid="learning-agent-toggle"
              onClick={handleToggle}
              disabled={toggling || userRole === 'viewer'}
              className={`tactile-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:opacity-45 ${
                enabled ? 'bg-[#22C55E]' : 'bg-[#383838]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`tactile-switch-thumb pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            data-testid="learning-backup-btn"
            onClick={handleBackup}
            disabled={backingUp || userRole === 'viewer'}
            className="btn-secondary-tactile inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] font-medium whitespace-nowrap disabled:opacity-45"
          >
            <Download className="w-4 h-4 text-[#F97316]" />
            <span>{backingUp ? 'Backing Up...' : 'SQLite Backup'}</span>
          </button>

          <button
            type="button"
            onClick={() => void refreshLearningDashboard()}
            aria-label="Refresh Learning Agent metrics"
            className="btn-secondary-tactile inline-flex items-center justify-center w-10 h-10 rounded-[10px]"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Disabled Notice */}
      {!enabled && (
        <div
          data-testid="learning-disabled-banner"
          className="surface-card border-[#F97316]/35 bg-[#F97316]/12 px-5 py-4 flex items-start gap-3 text-[14px] text-[#F97316]"
        >
          <AlertTriangle className="w-5 h-5 text-[#F97316] shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-[#F97316]">Adaptive recommendations paused.</span>{' '}
            Existing SQLite operational records remain preserved, and HAWKEYE continues operating on live diagnostics.
          </div>
        </div>
      )}

      {/* 5 Key Metrics */}
      <section aria-label="Learning Agent Key Metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {keyMetrics.map((m) => (
          <div key={m.label} className="surface-elevated p-5 flex flex-col justify-between gap-3">
            <span className="text-[13px] font-medium text-[#B3B3B3]">{m.label}</span>
            <div className={`text-[28px] sm:text-[30px] font-semibold font-mono tabular-nums leading-none ${m.tone}`}>
              {m.value}
            </div>
            <span className="text-[12.5px] text-[#8A8A8A] truncate" title={m.sub}>
              {m.sub}
            </span>
          </div>
        ))}
      </section>

      {/* Learning Activity Summary */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BrainCircuit className="w-5 h-5 text-[#F97316]" />
            <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Learning Activity</h2>
          </div>
          <span className="text-[13px] font-mono text-[#B3B3B3]">
            SQLite WAL · {backups.length} backup{backups.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
          <div className="surface-inset p-4 space-y-1">
            <div className="text-[12.5px] text-[#B3B3B3]">Incidents Analyzed</div>
            <div className="text-[20px] font-semibold font-mono tabular-nums text-[#F5F5F5]">
              {metrics?.historicalIncidentsAnalyzed ?? 0}
            </div>
          </div>
          <div className="surface-inset p-4 space-y-1">
            <div className="text-[12.5px] text-[#B3B3B3]">Repeated Root Causes</div>
            <div className="text-[20px] font-semibold font-mono tabular-nums text-[#F97316]">
              {metrics?.repeatedRootCauses ?? 0}
            </div>
          </div>
          <div className="surface-inset p-4 space-y-1">
            <div className="text-[12.5px] text-[#B3B3B3]">Recommendations Generated</div>
            <div className="text-[20px] font-semibold font-mono tabular-nums text-[#F97316]">
              {metrics?.recommendationsGenerated ?? 0}
            </div>
          </div>
          <div className="surface-inset p-4 space-y-1">
            <div className="text-[12.5px] text-[#B3B3B3]">Latest Activity</div>
            <div
              className="text-[13.5px] text-[#F5F5F5] truncate"
              title={learningDashboard?.currentActivity}
            >
              {learningDashboard?.currentActivity ?? 'Operational memory ready'}
            </div>
          </div>
        </div>
      </section>

      {/* Primary Chart: Recovery Effectiveness (Successful vs Failed) */}
      <section className="surface-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Recovery Effectiveness</h2>
            <p className="text-[13px] text-[#B3B3B3] mt-0.5">
              Verified successful versus failed recovery attempts grouped by method.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowMoreCharts((v) => !v)}
            className="btn-secondary-tactile inline-flex items-center gap-2 px-3.5 h-9 rounded-[10px] text-[13px] font-medium whitespace-nowrap"
          >
            {showMoreCharts ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>{showMoreCharts ? 'Hide Additional Analytics' : 'More SQLite Analytics'}</span>
          </button>
        </div>

        {effectivenessChartData.length === 0 ? (
          <div className="h-60 flex items-center justify-center text-[14px] text-[#B3B3B3] border border-dashed border-[#383838] rounded-[12px] px-4 text-center">
            Record verified recovery outcomes in HAWKEYE or below to compare method effectiveness.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={effectivenessChartData}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#383838" />
                <XAxis type="number" allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 12 }} stroke="#383838" />
                <YAxis
                  type="category"
                  dataKey="shortMethod"
                  width={185}
                  tick={{ fill: '#D4D4D4', fontSize: 12 }}
                  stroke="#383838"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#1C1C1C',
                    borderColor: '#383838',
                    borderRadius: '10px',
                    fontSize: '13px',
                    color: '#F5F5F5',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="successes" name="Successful" stackId="a" fill="#22C55E" radius={[0, 4, 4, 0]} barSize={20} isAnimationActive={false} />
                <Bar dataKey="failures" name="Failed" stackId="a" fill="#EF4444" radius={[0, 4, 4, 0]} barSize={20} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Optional Expanded SQLite Analytics */}
        {showMoreCharts && (
          <div className="pt-5 border-t border-[#383838] grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="surface-inset p-4 space-y-3">
              <h3 className="text-[15px] font-semibold text-[#F5F5F5]">Incident History Trend</h3>
              {(charts?.incidentTrends ?? []).length === 0 ? (
                <div className="h-52 flex items-center justify-center text-[13px] text-[#8A8A8A]">
                  No historical trend records yet.
                </div>
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={charts?.incidentTrends ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#383838" />
                      <XAxis dataKey="date" tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#1C1C1C',
                          borderColor: '#383838',
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area type="monotone" dataKey="total" name="Total" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.18} isAnimationActive={false} />
                      <Area type="monotone" dataKey="successful" name="Successful" stroke="#22C55E" fill="#22C55E" fillOpacity={0.18} isAnimationActive={false} />
                      <Area type="monotone" dataKey="failed" name="Failed" stroke="#EF4444" fill="#EF4444" fillOpacity={0.14} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="surface-inset p-4 space-y-3">
              <h3 className="text-[15px] font-semibold text-[#F5F5F5]">Verified Recovery Outcomes</h3>
              {!hasOutcomeData ? (
                <div className="h-52 flex items-center justify-center text-[13px] text-[#8A8A8A]">
                  No verified outcomes recorded yet.
                </div>
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={charts?.recoveryOutcomes ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#383838" />
                      <XAxis dataKey="outcome" tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fill: '#B3B3B3', fontSize: 11 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#1C1C1C',
                          borderColor: '#383838',
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="count" name="Attempts" radius={[6, 6, 0, 0]} maxBarSize={48} isAnimationActive={false}>
                        {(charts?.recoveryOutcomes ?? []).map((entry) => (
                          <Cell key={entry.outcome} fill={OUTCOME_COLORS[entry.outcome] ?? '#F97316'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Learned Insights (if any exist) */}
      {insights.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#F97316]" />
            <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Derived Operational Insights</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {insights.slice(0, 6).map((ins) => (
              <div key={ins.insightKey} className="surface-card p-5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span
                    className={`font-medium ${
                      ins.insightType === 'SUCCESSFUL_RECOVERY_PATTERN'
                        ? 'text-[#22C55E]'
                        : ins.insightType === 'FAILED_RECOVERY_WARNING'
                          ? 'text-[#EF4444]'
                          : 'text-[#F97316]'
                    }`}
                  >
                    {ins.insightType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}
                  </span>
                  <span className="font-mono text-[#B3B3B3] tabular-nums">
                    n = {ins.sampleSize}
                    {ins.successRatePct !== null ? ` · ${ins.successRatePct}%` : ''}
                  </span>
                </div>
                <h3 className="text-[15px] font-semibold text-[#F5F5F5]">{ins.title}</h3>
                <p className="text-[13.5px] text-[#B3B3B3] leading-relaxed">{ins.summary}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Searchable Historical Comparison Table */}
      <section className="surface-card overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#383838] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Historical Operational Memory</h2>
            <p className="text-[13px] text-[#B3B3B3] mt-0.5">
              Select any incident row to inspect similarity comparisons and adaptive recommendations below.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#8A8A8A] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search incidents, root cause..."
              aria-label="Search historical incidents"
              className="w-full pl-10 pr-3.5 h-10 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-[10px] text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#383838] text-[12.5px] font-medium text-[#B3B3B3] bg-[#1C1C1C]">
                <th className="py-3.5 px-5">Incident ID</th>
                <th className="py-3.5 px-5">Incident Type</th>
                <th className="py-3.5 px-5">Root Cause</th>
                <th className="py-3.5 px-5">Recovery Method</th>
                <th className="py-3.5 px-5">Outcome</th>
                <th className="py-3.5 px-5 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#383838] text-[14px]">
              {filteredMemory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-5 text-center text-[#B3B3B3]">
                    No historical incidents found in SQLite for {operatingMode} mode.
                  </td>
                </tr>
              ) : (
                filteredMemory.slice(0, 20).map((row) => {
                  const isSelected = activeComparisonId === row.incidentId;
                  return (
                    <tr
                      key={row.incidentId}
                      onClick={() => setSelectedIncidentId(row.incidentId)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#313131]' : 'hover:bg-[#313131]/60'
                      }`}
                    >
                      <td className="py-3.5 px-5 font-mono text-[13px] text-[#F97316] whitespace-nowrap">
                        {row.incidentId}
                      </td>
                      <td className="py-3.5 px-5 text-[#F5F5F5] whitespace-nowrap">
                        <div>{row.incidentType}</div>
                        <div className="text-[12px] text-[#8A8A8A] font-mono">{row.serviceIdentifier}</div>
                      </td>
                      <td
                        className="py-3.5 px-5 text-[#D4D4D4] max-w-xs truncate"
                        title={row.identifiedRootCause ?? ''}
                      >
                        {row.identifiedRootCause ?? 'Pending RCA'}
                      </td>
                      <td
                        className="py-3.5 px-5 text-[#B3B3B3] max-w-[220px] truncate"
                        title={row.recoveryActionPerformed ?? ''}
                      >
                        {row.recoveryActionPerformed ?? 'Not applied yet'}
                      </td>
                      <td className="py-3.5 px-5 whitespace-nowrap text-[13px] font-medium">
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
                          {row.recoveryOutcome
                            .replace(/_/g, ' ')
                            .toLowerCase()
                            .replace(/\b\w/g, (c) => c.toUpperCase())}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedIncidentId(row.incidentId);
                          }}
                          className="text-[13px] font-medium text-[#F97316] hover:text-[#FB923C]"
                        >
                          Compare
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Expandable / Selected Historical Comparison & Verification Detail Panel */}
      <HistoricalIncidentComparison incidentId={activeComparisonId} />
    </div>
  );
};
