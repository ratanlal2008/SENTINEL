import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  Bell,
  BrainCircuit,
  Cpu,
  FileSearch,
  Globe,
  HardDrive,
  Pause,
  Play,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { type NavSection, useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { AgentName, DashboardMetrics, IntegrationConfig } from '../shared/types';
import { ConnectionStatusLabel } from '../components/StatusText';
import { HawkeyeControlCard } from '../components/HawkeyeControlCard';
import { persistIncidentToFirestore } from '../lib/firestoreSync';

const AGENT_DIRECTORY: Array<{
  id: AgentName;
  name: string;
  summary: string;
  targetNav: NavSection;
  actionLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'MONITORING_AGENT',
    name: 'Monitoring Agent',
    summary: 'Collects website telemetry, normalizes logs, and redacts secrets.',
    targetNav: 'error-logs',
    actionLabel: 'View Logs',
    icon: Radio,
  },
  {
    id: 'ERROR_DETECTION_AGENT',
    name: 'Error Detection Agent',
    summary: 'Categorizes runtime errors, deduplicates bursts, and opens incidents.',
    targetNav: 'error-logs',
    actionLabel: 'Inspect Errors',
    icon: FileSearch,
  },
  {
    id: 'WEBSITE_CRASH_DETECTION_AGENT',
    name: 'Website Crash Detection',
    summary: 'Runs DNS, SSL/TLS, and HTTP probes to detect outages and crashes.',
    targetNav: 'sentinel-ai',
    actionLabel: 'Scan URL',
    icon: Globe,
  },
  {
    id: 'LEARNING_AGENT',
    name: 'Learning Agent',
    summary: 'Analyzes SQLite incident history to guide future recovery actions.',
    targetNav: 'learning-agent',
    actionLabel: 'Open Learning Agent',
    icon: BrainCircuit,
  },
  {
    id: 'MALWARE_DETECTION_AGENT',
    name: 'Malware Detection Agent',
    summary: 'Detects suspicious threat signals passively (detection-only).',
    targetNav: 'sentinel-ai',
    actionLabel: 'Inspect Scans',
    icon: ShieldAlert,
  },
  {
    id: 'SPAM_DETECTION_AGENT',
    name: 'Spam Detection Agent',
    summary: 'Identifies SEO spam and hidden link tampering (detection-only).',
    targetNav: 'sentinel-ai',
    actionLabel: 'Inspect Scans',
    icon: AlertOctagon,
  },
  {
    id: 'RECOVERY_VERIFICATION_AGENT',
    name: 'Recovery Verification',
    summary: 'Runs sandbox checks and live probes to verify recovery health.',
    targetNav: 'hawkeye',
    actionLabel: 'Verify Recovery',
    icon: ShieldCheck,
  },
];

export const LiveMonitoringView: React.FC = () => {
  const {
    operatingMode,
    settings,
    refreshSettings,
    sseStatus,
    streamEvents,
    activeAgents,
    learningDashboard,
    notifications,
    dismissNotification,
    clearNotifications,
    navigateToIncident,
    setActiveNav,
    dataRevision,
    showToast,
  } = useSentinel();

  const [integrations, setIntegrations] = useState<IntegrationConfig[]>([]);
  const [dashMetrics, setDashMetrics] = useState<DashboardMetrics | null>(null);
  const [busy, setBusy] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [streamPaused, setStreamPaused] = useState(false);
  const [agentFilter, setAgentFilter] = useState<string>('ALL');

  const loadMonitoringContext = async () => {
    try {
      const [intRes, dashRes] = await Promise.all([
        sentinelApi.getIntegrations(),
        sentinelApi.dashboard(operatingMode, 'day'),
      ]);
      setIntegrations(intRes.items);
      setDashMetrics(dashRes.metrics);
    } catch {
      // Ignore transient startup errors
    }
  };

  useEffect(() => {
    void loadMonitoringContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operatingMode, dataRevision]);

  const handleStartMonitoring = async () => {
    setBusy(true);
    try {
      await sentinelApi.startMonitoring(operatingMode);
      await refreshSettings();
      await loadMonitoringContext();
      showToast('success', 'Real-time monitoring activated.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to start monitoring');
    } finally {
      setBusy(false);
    }
  };

  const handleStopMonitoring = async () => {
    setBusy(true);
    try {
      await sentinelApi.stopMonitoring(operatingMode);
      await refreshSettings();
      await loadMonitoringContext();
      showToast('info', 'Monitoring paused.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to stop monitoring');
    } finally {
      setBusy(false);
    }
  };

  const handleSendTestWebhook = async () => {
    setWebhookBusy(true);
    try {
      const samplePayload = {
        timestamp: new Date().toISOString(),
        level: 'CRITICAL',
        service: 'api',
        httpStatus: 500,
        requestId: `req_wh_${Date.now().toString().slice(-6)}`,
        message:
          'HTTP 500 Internal Server Error: Upstream Stripe webhook signature check threw TypeError in /api/billing/webhook',
        stack:
          'TypeError: Cannot read properties of undefined (reading "headers")\n  at verifyWebhook (/app/src/routes/billing.ts:52:19)\n  at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)',
      };
      const res = await sentinelApi.sendWebhookTest(operatingMode, samplePayload);
      for (const inc of res.createdIncidents) {
        void persistIncidentToFirestore(inc);
      }
      showToast('success', `Webhook ingested (${res.ingestedLogs.length} log). Live stream updated.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Webhook test failed');
    } finally {
      setWebhookBusy(false);
    }
  };

  const monitoringActive = settings?.monitoringActive ?? false;

  // Derive real CPU/Memory strictly from actual persisted telemetry (never fabricate)
  const latestTelemetry = useMemo(() => {
    const records = learningDashboard?.recentMemory ?? [];
    const withCpu = records.find((r) => r.cpuUsage !== null && r.cpuUsage !== undefined);
    const withMem = records.find((r) => r.memoryUsage !== null && r.memoryUsage !== undefined);
    return {
      cpu: withCpu?.cpuUsage ?? null,
      memory: withMem?.memoryUsage ?? null,
    };
  }, [learningDashboard?.recentMemory]);

  const websiteStatusDisplay = useMemo(() => {
    if (dashMetrics?.websiteUptimePct === null || dashMetrics?.websiteUptimePct === undefined) {
      return { value: 'No telemetry', sub: 'Connect a monitoring source', tone: 'text-slate-400' };
    }
    if (dashMetrics.websiteUptimePct >= 99.5 && dashMetrics.criticalErrors === 0) {
      return {
        value: 'Healthy',
        sub: `${dashMetrics.websiteUptimePct}% uptime`,
        tone: 'text-emerald-400',
      };
    }
    if (dashMetrics.websiteUptimePct >= 97) {
      return {
        value: 'Degraded',
        sub: `${dashMetrics.websiteUptimePct}% uptime`,
        tone: 'text-amber-300',
      };
    }
    return {
      value: 'Critical',
      sub: `${dashMetrics.websiteUptimePct}% uptime`,
      tone: 'text-red-400',
    };
  }, [dashMetrics]);

  // Combine real agent runs + real SSE stream events into a clean unified Activity Stream
  const activityRows = useMemo(() => {
    const rows: Array<{
      id: string;
      timestamp: string;
      incidentId: string;
      agent: string;
      activity: string;
      result: string;
      resultTone: string;
    }> = [];

    for (const run of activeAgents) {
      rows.push({
        id: `agent-${run.incidentId}-${run.agent}-${run.startedAt}`,
        timestamp: run.completedAt ?? run.startedAt,
        incidentId: run.incidentId || '—',
        agent: run.agent.replace(/_/g, ' '),
        activity: run.outputSummary || run.responsibility || 'Agent execution',
        result: run.status,
        resultTone:
          run.status === 'COMPLETED'
            ? 'text-emerald-400'
            : run.status === 'RUNNING'
              ? 'text-[#16B9F4]'
              : 'text-red-400',
      });
    }

    for (const evt of streamEvents) {
      const payload = evt.payload as Record<string, unknown>;
      const incId = String(payload.incidentId ?? payload.scanId ?? '—');
      const agent = String(payload.agent ?? evt.type.replace(/_/g, ' '));
      const summary = String(
        payload.message ??
          payload.summary ??
          payload.outputSummary ??
          payload.title ??
          `Event: ${evt.type}`
      );
      rows.push({
        id: `sse-${evt.id}`,
        timestamp: evt.timestamp,
        incidentId: incId,
        agent,
        activity: summary,
        result: String(payload.status ?? 'Received'),
        resultTone: 'text-slate-300',
      });
    }

    rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    if (agentFilter !== 'ALL') {
      return rows.filter((r) => r.agent.toLowerCase().includes(agentFilter.toLowerCase()));
    }
    return rows.slice(0, 30);
  }, [activeAgents, streamEvents, agentFilter]);

  const [frozenRows, setFrozenRows] = useState(activityRows);
  useEffect(() => {
    if (!streamPaused) {
      setFrozenRows(activityRows);
    }
  }, [activityRows, streamPaused]);

  const displayedActivity = streamPaused ? frozenRows : activityRows;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[#F1F5FA]">
              Live Monitoring
            </h1>
            <span className="inline-flex items-center gap-2 text-[13px] font-medium text-[#94A3B8]">
              <span
                className={`w-2 h-2 rounded-full ${
                  sseStatus === 'CONNECTED'
                    ? 'bg-emerald-400'
                    : sseStatus === 'RECONNECTING'
                      ? 'bg-amber-400'
                      : 'bg-red-400'
                }`}
              />
              {sseStatus === 'CONNECTED'
                ? 'Stream Connected'
                : sseStatus === 'RECONNECTING'
                  ? 'Reconnecting'
                  : 'Disconnected'}
            </span>
          </div>
          <p className="text-[14px] sm:text-[15px] text-[#94A3B8]">
            Real-time website health and agent activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleSendTestWebhook}
            disabled={webhookBusy}
            className="btn-secondary-tactile inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] font-medium whitespace-nowrap"
          >
            <Send className="w-4 h-4 text-[#16B9F4]" />
            <span>{webhookBusy ? 'Sending...' : 'Send Webhook Event'}</span>
          </button>

          {monitoringActive ? (
            <button
              type="button"
              onClick={handleStopMonitoring}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] font-semibold bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/35 transition-colors whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop Monitoring</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartMonitoring}
              disabled={busy}
              className="btn-primary-tactile inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start Monitoring</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 Clean Top Telemetry Status Cards */}
      <section aria-label="Live Telemetry Status" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
        <div className="surface-elevated p-5 space-y-2.5">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#94A3B8]">
            <span>Website Status</span>
            <Globe className="w-4 h-4 text-[#16B9F4]" />
          </div>
          <div className={`text-[26px] font-semibold leading-tight ${websiteStatusDisplay.tone}`}>
            {websiteStatusDisplay.value}
          </div>
          <div className="text-[13px] text-[#64748B]">{websiteStatusDisplay.sub}</div>
        </div>

        <div className="surface-elevated p-5 space-y-2.5">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#94A3B8]">
            <span>Active Incidents</span>
            <Activity className="w-4 h-4 text-amber-300" />
          </div>
          <div
            className={`text-[28px] font-semibold font-mono tabular-nums leading-tight ${
              (dashMetrics?.activeIncidents ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            {dashMetrics ? dashMetrics.activeIncidents : '—'}
          </div>
          <div className="text-[13px] text-[#64748B]">
            Receiver: {monitoringActive ? 'Active' : 'Paused'}
          </div>
        </div>

        <div className="surface-elevated p-5 space-y-2.5">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#94A3B8]">
            <span>CPU Usage</span>
            <Cpu className="w-4 h-4 text-[#16B9F4]" />
          </div>
          <div className="text-[28px] font-semibold font-mono tabular-nums leading-tight text-[#F1F5FA]">
            {latestTelemetry.cpu !== null ? `${latestTelemetry.cpu}%` : '—'}
          </div>
          <div className="text-[13px] text-[#64748B]">
            {latestTelemetry.cpu !== null ? 'Latest recorded incident metric' : 'No telemetry available'}
          </div>
        </div>

        <div className="surface-elevated p-5 space-y-2.5">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#94A3B8]">
            <span>Memory Usage</span>
            <HardDrive className="w-4 h-4 text-[#8B7CFF]" />
          </div>
          <div className="text-[28px] font-semibold font-mono tabular-nums leading-tight text-[#F1F5FA]">
            {latestTelemetry.memory !== null ? `${latestTelemetry.memory}%` : '—'}
          </div>
          <div className="text-[13px] text-[#64748B]">
            {latestTelemetry.memory !== null ? 'Latest recorded incident metric' : 'No telemetry available'}
          </div>
        </div>
      </section>

      {/* Critical Incident Alerts (Only when present) */}
      {notifications.length > 0 && (
        <section className="surface-card border-red-500/35 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-red-400 text-[15px] font-semibold">
              <Bell className="w-4 h-4" />
              <span>Critical Alerts ({notifications.length})</span>
            </div>
            <button
              type="button"
              onClick={clearNotifications}
              className="text-[13px] text-[#94A3B8] hover:text-white"
            >
              Clear All
            </button>
          </div>
          <div className="divide-y divide-slate-800/75">
            {notifications.map((n) => (
              <div key={n.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-red-200 truncate">{n.title}</div>
                  <div className="text-[12.5px] text-[#94A3B8] font-mono truncate">
                    {n.incidentId} · {n.service} · {new Date(n.timestamp).toLocaleTimeString()}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <button
                    type="button"
                    onClick={() => navigateToIncident('hawkeye', n.incidentId)}
                    className="text-[13px] font-medium text-[#16B9F4] hover:text-sky-300"
                  >
                    Investigate
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissNotification(n.id)}
                    className="text-[13px] text-[#64748B] hover:text-slate-300"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Compact HAWKEYE Overview Card */}
      <HawkeyeControlCard onOpenWorkspace={() => setActiveNav('hawkeye')} />

      {/* Clean Agent Monitoring Grid */}
      <section aria-label="Agent Monitoring" data-testid="agent-control-center" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[#F1F5FA]">Agent Monitoring</h2>
            <p className="text-[13px] text-[#94A3B8] mt-0.5">
              Active detection, verification, and adaptive learning agents
            </p>
          </div>
          <span className="text-[13px] font-mono text-[#94A3B8]">8 Agents Total</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {AGENT_DIRECTORY.map((agent) => {
            const Icon = agent.icon;
            const latestRun = activeAgents.find((a) => a.agent === agent.id);
            const isLearning = agent.id === 'LEARNING_AGENT';

            const statusText = isLearning
              ? learningDashboard?.enabled === false
                ? 'Disabled'
                : learningDashboard?.status ?? 'Active'
              : latestRun
                ? latestRun.status.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
                : agent.id === 'MONITORING_AGENT'
                  ? monitoringActive
                    ? 'Active'
                    : 'Paused'
                  : 'Ready';

            const statusColor =
              statusText === 'Running'
                ? 'text-[#16B9F4]'
                : statusText === 'Failed' || statusText === 'Error'
                  ? 'text-red-400'
                  : statusText === 'Paused' || statusText === 'Disabled'
                    ? 'text-amber-300'
                    : 'text-emerald-400';

            return (
              <div
                key={agent.id}
                data-agent-id={agent.id}
                className="surface-card p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-[18px] h-[18px] shrink-0 ${
                          isLearning ? 'text-[#8B7CFF]' : 'text-[#16B9F4]'
                        }`}
                      />
                      <h3 className="text-[15.5px] font-semibold text-[#F1F5FA] truncate">
                        {agent.name}
                      </h3>
                    </div>
                    <span className={`text-[12.5px] font-medium shrink-0 ${statusColor}`}>
                      {statusText}
                    </span>
                  </div>
                  <p className="text-[13.5px] text-[#94A3B8] leading-relaxed">{agent.summary}</p>
                </div>

                <div className="pt-3 border-t border-slate-800/70 flex items-center justify-between gap-2 text-[13px]">
                  <span className="text-[#64748B] truncate">
                    {latestRun?.completedAt
                      ? `Last run ${new Date(latestRun.completedAt).toLocaleTimeString()}`
                      : isLearning && learningDashboard
                        ? `${learningDashboard.metrics.totalHistoricalIncidents} SQLite records`
                        : 'Standing by'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveNav(agent.targetNav)}
                    className="inline-flex items-center gap-1 font-medium text-[#16B9F4] hover:text-sky-300 shrink-0 whitespace-nowrap"
                  >
                    <span>{agent.actionLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Compact Live Activity Stream */}
      <section className="surface-card overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-800/75 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[#F1F5FA]">Live Activity Stream</h2>
            <p className="text-[13px] text-[#94A3B8] mt-0.5">
              Verified backend events and agent runs published over Server-Sent Events
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <select
              aria-label="Filter stream by agent"
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="px-3 h-9 text-[13px] bg-[#0B1220] border border-slate-800 rounded-[10px] text-slate-200 focus:outline-none focus:border-[#16B9F4]"
            >
              <option value="ALL">All Agents</option>
              <option value="HAWKEYE">HAWKEYE</option>
              <option value="LEARNING">Learning Agent</option>
              <option value="MONITORING">Monitoring</option>
              <option value="ERROR">Error Detection</option>
            </select>
            <button
              type="button"
              onClick={() => setStreamPaused((p) => !p)}
              className="btn-secondary-tactile inline-flex items-center gap-1.5 px-3.5 h-9 rounded-[10px] text-[13px] font-medium whitespace-nowrap"
            >
              {streamPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{streamPaused ? 'Resume' : 'Pause'}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[12.5px] font-medium text-[#94A3B8] bg-[#0D1524]">
                <th className="py-3 px-5">Timestamp</th>
                <th className="py-3 px-5">Incident ID</th>
                <th className="py-3 px-5">Agent</th>
                <th className="py-3 px-5">Activity</th>
                <th className="py-3 px-5 text-right">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-[13.5px]">
              {displayedActivity.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-5 text-center text-[#94A3B8]">
                    Connected and listening. Send a webhook event or ingest logs to observe real-time activity.
                  </td>
                </tr>
              ) : (
                displayedActivity.map((row) => (
                  <tr key={row.id} className="hover:bg-[#17243A]/55 transition-colors">
                    <td className="py-3 px-5 font-mono text-[12.5px] text-[#94A3B8] whitespace-nowrap tabular-nums">
                      {new Date(row.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-3 px-5 font-mono text-[12.5px] text-[#16B9F4] whitespace-nowrap">
                      {row.incidentId}
                    </td>
                    <td className="py-3 px-5 text-[#F1F5FA] font-medium whitespace-nowrap">
                      {row.agent}
                    </td>
                    <td className="py-3 px-5 text-[#CBD5E1] max-w-md truncate" title={row.activity}>
                      {row.activity}
                    </td>
                    <td className={`py-3 px-5 text-right font-medium whitespace-nowrap ${row.resultTone}`}>
                      {row.result}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Connected Sources Summary */}
      <section className="surface-card overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-800/75 flex items-center justify-between gap-3">
          <h2 className="text-[16px] font-semibold text-[#F1F5FA]">Connected Sources</h2>
          <button
            type="button"
            onClick={() => setActiveNav('integrations')}
            className="text-[13.5px] font-medium text-[#16B9F4] hover:text-sky-300"
          >
            Manage Integrations
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[12.5px] font-medium text-[#94A3B8] bg-[#0D1524]">
                <th className="py-3 px-5">Source</th>
                <th className="py-3 px-5">Category</th>
                <th className="py-3 px-5">Status</th>
                <th className="py-3 px-5 text-right">Last Tested</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-[13.5px]">
              {integrations.map((src) => (
                <tr key={src.provider} className="hover:bg-[#17243A]/50 transition-colors">
                  <td className="py-3 px-5 font-medium text-[#F1F5FA]">{src.name}</td>
                  <td className="py-3 px-5 text-[#94A3B8]">{src.category}</td>
                  <td className="py-3 px-5">
                    <ConnectionStatusLabel status={src.status} />
                  </td>
                  <td className="py-3 px-5 text-right font-mono text-[12.5px] text-[#94A3B8] tabular-nums">
                    {src.lastTestedAt ? new Date(src.lastTestedAt).toLocaleString() : 'Not tested'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
