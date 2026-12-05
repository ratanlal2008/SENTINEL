import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowRight,
  Bell,
  FileSearch,
  Globe,
  Play,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { type NavSection, useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { AgentName, IntegrationConfig } from '../shared/types';
import { ConnectionStatusLabel } from '../components/StatusText';
import { HawkeyeControlCard } from '../components/HawkeyeControlCard';
import { LearningAgentControlCard } from '../components/LearningAgentControlCard';
import { HistoricalIncidentComparison } from '../components/HistoricalIncidentComparison';
import { persistIncidentToFirestore } from '../lib/firestoreSync';

const CONTROL_CENTER_AGENTS: Array<{
  id: AgentName;
  name: string;
  role: string;
  targetNav: NavSection;
  actionLabel: string;
  policyBadge?: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'MONITORING_AGENT',
    name: 'Monitoring Agent',
    role: 'Collects website telemetry, normalizes incoming logs, redacts secrets, and maintains live stream health.',
    targetNav: 'error-logs',
    actionLabel: 'View Logs',
    icon: Radio,
  },
  {
    id: 'ERROR_DETECTION_AGENT',
    name: 'Error Detection Agent',
    role: 'Detects runtime failures, categorizes error severity, deduplicates bursts, and opens tracked incidents.',
    targetNav: 'error-logs',
    actionLabel: 'Inspect Errors',
    icon: FileSearch,
  },
  {
    id: 'WEBSITE_CRASH_DETECTION_AGENT',
    name: 'Website Crash Detection Agent',
    role: 'Performs real DNS, SSL/TLS, HTTP, and redirect probes to detect crashes, outages, and 4xx/5xx failures.',
    targetNav: 'sentinel-ai',
    actionLabel: 'Scan URL',
    icon: Globe,
  },
  {
    id: 'MALWARE_DETECTION_AGENT',
    name: 'Malware Detection Agent',
    role: 'Checks threat intelligence feeds and passive page signals for malware or phishing. Detection and reporting only.',
    targetNav: 'sentinel-ai',
    actionLabel: 'Inspect Scans',
    policyBadge: 'DETECTION-ONLY',
    icon: ShieldAlert,
  },
  {
    id: 'SPAM_DETECTION_AGENT',
    name: 'Spam Detection Agent',
    role: 'Detects SEO spam, hidden links, ad injections, and baseline tampering. Never modifies website content.',
    targetNav: 'sentinel-ai',
    actionLabel: 'Inspect Scans',
    policyBadge: 'DETECTION-ONLY',
    icon: AlertOctagon,
  },
  {
    id: 'RECOVERY_VERIFICATION_AGENT',
    name: 'Recovery Verification Agent',
    role: 'Executes isolated sandbox tests and live follow-up website probes to confirm recovery after repair.',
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
    notifications,
    dismissNotification,
    clearNotifications,
    navigateToIncident,
    setActiveNav,
    showToast,
  } = useSentinel();

  const [integrations, setIntegrations] = useState<IntegrationConfig[]>([]);
  const [busy, setBusy] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [comparisonIncidentId, setComparisonIncidentId] = useState<string | null>(null);

  const loadIntegrations = async () => {
    try {
      const res = await sentinelApi.getIntegrations();
      setIntegrations(res.items);
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    loadIntegrations();
  }, [operatingMode]);

  const handleStartMonitoring = async () => {
    setBusy(true);
    try {
      await sentinelApi.startMonitoring(operatingMode);
      await refreshSettings();
      await loadIntegrations();
      showToast('success', 'Real-time monitoring activated for connected sources.');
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
      await loadIntegrations();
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
        message: 'HTTP 500 Internal Server Error: Upstream Stripe webhook signature check threw TypeError in /api/billing/webhook',
        stack:
          'TypeError: Cannot read properties of undefined (reading "headers")\n  at verifyWebhook (/app/src/routes/billing.ts:52:19)\n  at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)',
      };
      const res = await sentinelApi.sendWebhookTest(operatingMode, samplePayload);
      for (const inc of res.createdIncidents) {
        void persistIncidentToFirestore(inc);
      }
      showToast(
        'success',
        `Webhook ingested (${res.ingestedLogs.length} log). Live SSE stream updated.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Webhook test failed');
    } finally {
      setWebhookBusy(false);
    }
  };

  const monitoringActive = settings?.monitoringActive ?? false;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 tracking-tight">Live Monitoring</h1>
          <p className="text-sm text-slate-400 mt-1">
            Server-Sent Events real-time telemetry with automatic reconnection. Events publish only when real backend activity occurs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleSendTestWebhook}
            disabled={webhookBusy}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            {webhookBusy ? 'Sending...' : 'Send Live Webhook Event'}
          </button>
          {monitoringActive ? (
            <button
              type="button"
              onClick={handleStopMonitoring}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-red-600 hover:bg-red-500 text-white rounded-md transition-colors whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              Stop Monitoring
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartMonitoring}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Start Monitoring
            </button>
          )}
        </div>
      </div>

      {/* Real-time Status Summary Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#0F172A] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">SSE Stream Channel</div>
          <div className="mt-2 font-mono text-sm font-semibold">
            <span className={sseStatus === 'CONNECTED' ? 'text-emerald-400' : sseStatus === 'RECONNECTING' ? 'text-amber-400' : 'text-red-400'}>
              {sseStatus}
            </span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Endpoint: /api/stream (auto-reconnect + polling fallback)</div>
        </div>
        <div className="bg-[#0F172A] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Monitoring Receiver State</div>
          <div className="mt-2 font-mono text-sm font-semibold">
            <span className={monitoringActive ? 'text-emerald-400' : 'text-amber-400'}>
              {monitoringActive ? 'ACTIVE' : 'STOPPED'}
            </span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Mode: {operatingMode} MODE</div>
        </div>
        <div className="bg-[#0F172A] border border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-400">Webhook Ingestion Endpoint</div>
          <div className="mt-2 font-mono text-xs text-sky-400 truncate">POST /api/webhooks/logs</div>
          <div className="text-xs text-slate-500 mt-1">Accepts JSON, JSONL, plain stack traces, and CSV</div>
        </div>
      </div>

      {/* Critical Incident Alerts */}
      {notifications.length > 0 && (
        <section className="bg-[#0F172A] border border-red-500/40 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-red-400 text-sm font-semibold">
              <Bell className="w-4 h-4" />
              <span>Critical Incident Alerts ({notifications.length})</span>
            </div>
            <button
              type="button"
              onClick={clearNotifications}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Clear All
            </button>
          </div>
          <div className="divide-y divide-slate-800/80">
            {notifications.map((n) => (
              <div key={n.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-red-300 truncate">{n.title}</div>
                  <div className="text-xs text-slate-400 font-mono truncate">
                    {n.incidentId} · {n.service} · {new Date(n.timestamp).toLocaleTimeString()}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => navigateToIncident('hawkeye', n.incidentId)}
                    className="text-xs font-medium text-sky-400 hover:text-sky-300"
                  >
                    Investigate with HAWKEYE
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissNotification(n.id)}
                    className="text-xs text-slate-500 hover:text-slate-300"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* AI Agent Control Center (8 Active Agents including HAWKEYE & LEARNING AGENT) */}
      <section aria-label="AI Agent Control Center" data-testid="agent-control-center" className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">AI Agent Control Center</h2>
            <p className="text-xs text-slate-400">
              Eight active autonomous agents coordinated through Project Sentinel — including unified HAWKEYE (RCA, AI Debugging &amp; Auto-Repair) and LEARNING AGENT (Adaptive Intelligence Engine)
            </p>
          </div>
          <span className="font-mono text-xs text-sky-400">8 Active Agents</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 p-5">
          <HawkeyeControlCard onOpenWorkspace={() => setActiveNav('hawkeye')} />
          <LearningAgentControlCard
            onSelectIncidentForComparison={(id) => setComparisonIncidentId(id)}
          />
          {CONTROL_CENTER_AGENTS.map((agent) => {
            const Icon = agent.icon;
            const latestRun = activeAgents.find((a) => a.agent === agent.id);
            const statusText = latestRun
              ? latestRun.status
              : agent.id === 'MONITORING_AGENT'
                ? monitoringActive
                  ? 'ACTIVE'
                  : 'PAUSED'
                : 'READY';
            const statusColor =
              statusText === 'RUNNING'
                ? 'text-cyan-400'
                : statusText === 'FAILED'
                  ? 'text-red-400'
                  : statusText === 'PAUSED'
                    ? 'text-amber-400'
                    : 'text-emerald-400';

            return (
              <div
                key={agent.id}
                data-agent-id={agent.id}
                className="bg-[#090F1D] border border-slate-800/90 rounded-lg p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <Icon className="w-4 h-4 text-sky-400 shrink-0" />
                      <h3 className="text-sm font-semibold text-slate-100 truncate">{agent.name}</h3>
                      {agent.policyBadge && (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-950/50 border border-amber-500/35 text-amber-300 shrink-0">
                          {agent.policyBadge}
                        </span>
                      )}
                    </div>
                    <span className={`font-mono text-[11px] font-semibold shrink-0 ${statusColor}`}>
                      {statusText}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{agent.role}</p>
                  {latestRun?.outputSummary && (
                    <p className="text-[11px] font-mono text-slate-300 border-t border-slate-800/80 pt-2 truncate" title={latestRun.outputSummary}>
                      Last run ({latestRun.incidentId}): {latestRun.outputSummary}
                    </p>
                  )}
                </div>
                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="font-mono text-[11px] text-slate-500">
                    {latestRun?.durationMs ? `${latestRun.durationMs}ms` : agent.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveNav(agent.targetNav)}
                    className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-medium"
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

      {/* Historical Incident Comparison & Adaptive Recovery Recommendation */}
      <HistoricalIncidentComparison incidentId={comparisonIncidentId} />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Live Agent Execution Monitor */}
        <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Active AI Agent Orchestrator Feed</h2>
              <p className="text-xs text-slate-400">Live execution state, start/completion timestamps, and outputs</p>
            </div>
            <span className="text-xs font-mono text-slate-500">{activeAgents.length} recent</span>
          </div>
          <div className="divide-y divide-slate-800/70 max-h-96 overflow-y-auto">
            {activeAgents.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                No agents executed in this session yet. Ingest a log or run HAWKEYE to observe live agent execution states.
              </div>
            ) : (
              activeAgents.map((a, idx) => (
                <div key={`${a.incidentId}-${a.agent}-${idx}`} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-sky-300">{a.agent}</span>
                    <span
                      className={`font-mono text-xs font-medium ${
                        a.status === 'COMPLETED'
                          ? 'text-emerald-400'
                          : a.status === 'RUNNING'
                            ? 'text-cyan-400'
                            : 'text-red-400'
                      }`}
                    >
                      {a.status}
                      {a.durationMs ? ` · ${a.durationMs}ms` : ''}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 font-mono">
                    Incident: {a.incidentId} · Started: {new Date(a.startedAt).toLocaleTimeString()}
                    {a.completedAt ? ` · Completed: ${new Date(a.completedAt).toLocaleTimeString()}` : ''}
                  </div>
                  {a.outputSummary && <p className="text-xs text-slate-300">{a.outputSummary}</p>}
                  {a.error && <p className="text-xs text-red-400">{a.error}</p>}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Incoming Real-time Stream Events */}
        <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Incoming Event Stream</h2>
              <p className="text-xs text-slate-400">Real backend events pushed via SSE (no synthetic traffic)</p>
            </div>
            <span className="text-xs font-mono text-slate-500">{streamEvents.length} events</span>
          </div>
          <div className="divide-y divide-slate-800/70 max-h-96 overflow-y-auto font-mono text-xs">
            {streamEvents.length === 0 ? (
              <div className="p-6 text-slate-500 font-sans text-sm">
                Connected and listening. Click &quot;Send Live Webhook Event&quot; above or upload a log file to see live events arrive immediately.
              </div>
            ) : (
              streamEvents.map((evt) => (
                <div key={evt.id} className="p-3.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-cyan-400 font-semibold">{evt.type}</span>
                    <span>{new Date(evt.timestamp).toLocaleTimeString()}</span>
                  </div>
                  <div className="text-slate-300 break-words">
                    {JSON.stringify(evt.payload)}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Configured Source Status Table */}
      <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">Monitoring Source Connection Status</h2>
          <button
            type="button"
            onClick={() => setActiveNav('integrations')}
            className="text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            Manage Integrations
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 bg-[#0B1222]">
                <th className="py-2.5 px-4 font-medium">Source</th>
                <th className="py-2.5 px-4 font-medium">Category</th>
                <th className="py-2.5 px-4 font-medium">Connection Status</th>
                <th className="py-2.5 px-4 font-medium">Last Tested</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {integrations.map((src) => (
                <tr key={src.provider} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 font-medium text-slate-200">{src.name}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-400">{src.category}</td>
                  <td className="py-2.5 px-4"><ConnectionStatusLabel status={src.status} /></td>
                  <td className="py-2.5 px-4 font-mono text-xs text-slate-400">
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
