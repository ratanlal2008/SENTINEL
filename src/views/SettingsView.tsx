import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Bot,
  Check,
  Copy,
  Database,
  HardDriveDownload,
  Lock,
  LogIn,
  LogOut,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { AuditEvent, RepairMode } from '../shared/types';
import { persistSettingsToFirestore } from '../lib/firestoreSync';
import { SentinelLogo } from '../components/SentinelLogo';
import { SemanticStatusBadge } from '../components/StatusText';

type SettingsTab =
  | 'general'
  | 'ai-agents'
  | 'monitoring'
  | 'recovery-safety'
  | 'notifications'
  | 'database-storage'
  | 'security';

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'ai-agents', label: 'AI & Agents', icon: Bot },
  { id: 'monitoring', label: 'Monitoring', icon: Activity },
  { id: 'recovery-safety', label: 'Recovery & Safety', icon: ShieldCheck },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'database-storage', label: 'Database & Storage', icon: Database },
  { id: 'security', label: 'Security', icon: Lock },
];

interface NotificationPrefs {
  criticalAlerts: boolean;
  websiteAlerts: boolean;
  recoverySummary: boolean;
}

const NOTIF_STORAGE_KEY = 'sentinel_notification_prefs_v1';

function loadNotifPrefs(): NotificationPrefs {
  try {
    const raw = window.localStorage.getItem(NOTIF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
      return {
        criticalAlerts: parsed.criticalAlerts ?? true,
        websiteAlerts: parsed.websiteAlerts ?? true,
        recoverySummary: parsed.recoverySummary ?? true,
      };
    }
  } catch {
    // Ignore storage read failures
  }
  return { criticalAlerts: true, websiteAlerts: true, recoverySummary: true };
}

interface ToggleRowProps {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ title, description, checked, disabled, onChange }) => (
  <div className="surface-inset p-4 flex items-center justify-between gap-4">
    <div>
      <div className="text-[14.5px] font-medium text-[#F5F5F5]">{title}</div>
      <p className="text-[13px] text-[#B3B3B3] mt-0.5 leading-relaxed">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`tactile-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:opacity-45 ${
        checked ? 'bg-[#F97316]' : 'bg-[#383838]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`tactile-switch-thumb pointer-events-none inline-block h-5 w-5 rounded-full bg-white ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const SettingsView: React.FC = () => {
  const {
    operatingMode,
    setOperatingMode,
    settings,
    refreshSettings,
    sseStatus,
    notifications,
    clearNotifications,
    hawkeyeStatus,
    refreshHawkeyeStatus,
    toggleHawkeyeEnabled,
    learningDashboard,
    refreshLearningDashboard,
    toggleLearningAgentEnabled,
    user,
    userRole,
    setDemoRole,
    signInWithGoogle,
    signOutUser,
    firestoreConnected,
    geminiConfigured,
    apiBaseUrl,
    dataRevision,
    bumpRevision,
    showToast,
  } = useSentinel();

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestMsg, setGeminiTestMsg] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Storage & retention local drafts
  const [retentionDays, setRetentionDays] = useState<number>(90);
  const [retentionRecords, setRetentionRecords] = useState<number>(2000);
  const [maxLogsDraft, setMaxLogsDraft] = useState<number>(500);
  const [maxIncidentsDraft, setMaxIncidentsDraft] = useState<number>(200);

  // Notification preferences persisted to localStorage
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => loadNotifPrefs());

  useEffect(() => {
    sentinelApi
      .getAuditLogs(operatingMode)
      .then((res) => setAuditLogs(res.items))
      .catch(() => undefined);
  }, [operatingMode, dataRevision]);

  useEffect(() => {
    if (learningDashboard?.config) {
      setRetentionDays(learningDashboard.config.retentionMaxDays);
      setRetentionRecords(learningDashboard.config.retentionMaxRecords);
    }
  }, [learningDashboard?.config]);

  useEffect(() => {
    if (settings) {
      setMaxLogsDraft(settings.retentionMaxLogs);
      setMaxIncidentsDraft(settings.retentionMaxIncidents);
    }
  }, [settings]);

  const updateNotifPref = (key: keyof NotificationPrefs, value: boolean) => {
    const next = { ...notifPrefs, [key]: value };
    setNotifPrefs(next);
    try {
      window.localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write errors
    }
    showToast('success', 'Notification preference saved.');
  };

  const handleSaveSetting = async (
    patch: Partial<{
      defaultRepairMode: RepairMode;
      autoRollbackOnHealthFail: boolean;
      retentionMaxLogs: number;
      retentionMaxIncidents: number;
    }>
  ) => {
    setBusyAction('settings');
    try {
      const res = await sentinelApi.updateSettings(patch);
      await refreshSettings();
      await persistSettingsToFirestore({
        operatingMode: res.settings.operatingMode,
        defaultRepairMode: res.settings.defaultRepairMode,
        retentionDays: 30,
        autoRollbackOnHealthFail: res.settings.autoRollbackOnHealthFail,
      }).catch(() => undefined);
      showToast('success', 'Operational settings updated.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleMonitoringReceiver = async (nextActive: boolean) => {
    setBusyAction('monitoring');
    try {
      if (nextActive) {
        await sentinelApi.startMonitoring(operatingMode);
        showToast('success', `Live monitoring receiver started (${operatingMode} mode).`);
      } else {
        await sentinelApi.stopMonitoring(operatingMode);
        showToast('info', 'Live monitoring receiver paused.');
      }
      await refreshSettings();
      bumpRevision();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to update monitoring state');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateHawkeyeToggleField = async (
    field: 'autoInvestigateIncidents' | 'autoRepairAuthorizedWebsites' | 'autoRollbackOnFailure',
    value: boolean
  ) => {
    setBusyAction(field);
    try {
      await sentinelApi.updateHawkeyeConfig({ [field]: value }, operatingMode);
      await refreshHawkeyeStatus();
      showToast('success', 'HAWKEYE policy updated.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update HAWKEYE configuration');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackupSqlite = async () => {
    setBusyAction('backup');
    try {
      const res = await sentinelApi.createLearningBackup(operatingMode);
      await refreshLearningDashboard();
      showToast('success', `SQLite operational memory backup saved (${res.backup.fileName}).`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'SQLite backup failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('retention');
    try {
      await Promise.all([
        sentinelApi.updateLearningRetention(retentionDays, retentionRecords, operatingMode),
        sentinelApi.updateSettings({
          retentionMaxLogs: maxLogsDraft,
          retentionMaxIncidents: maxIncidentsDraft,
        }),
      ]);
      await Promise.all([refreshLearningDashboard(), refreshSettings()]);
      showToast('success', 'Database & log retention policies saved.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update retention policies');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestGemini = async () => {
    setTestingGemini(true);
    setGeminiTestMsg(null);
    try {
      const res = await sentinelApi.health(true);
      if (res.geminiCheck?.ok) {
        const msg = `Gemini API connected (${res.model}, ${res.geminiCheck.latencyMs}ms).`;
        setGeminiTestMsg(msg);
        showToast('success', msg);
      } else {
        const msg = res.geminiCheck?.error ?? 'Gemini API check failed.';
        setGeminiTestMsg(msg);
        showToast('error', msg);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Gemini connectivity check failed');
    } finally {
      setTestingGemini(false);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await sentinelApi.resetDemoData();
      bumpRevision();
      showToast('success', 'Demo dataset restored cleanly (Live mode data untouched).');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to reset demo data');
    } finally {
      setResetting(false);
    }
  };

  const curlSnippet = `curl -X POST "${apiBaseUrl}/api/webhooks/logs?mode=LIVE" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <FIREBASE_ID_TOKEN_OR_SENTINEL_API_KEY>" \\
  -d '{"timestamp":"2026-12-05T12:00:00Z","level":"CRITICAL","service":"api","message":"HTTP 500 Checkout timeout"}'`;

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 1500);
    } catch {
      showToast('error', 'Clipboard copy failed');
    }
  };

  return (
    <div className="space-y-6 pb-14">
      {/* Header */}
      <div>
        <h1 className="text-[26px] sm:text-[28px] font-bold text-[#F5F5F5] tracking-tight leading-tight">
          Settings
        </h1>
        <p className="text-[14.5px] text-[#B3B3B3] mt-1.5">
          Manage platform preferences, AI agents, safety policies, storage, and security access.
        </p>
      </div>

      {/* 7-Section Layout: Vertical Rail on Desktop, Horizontal Scroll Tabs on Mobile */}
      <div className="grid grid-cols-1 lg:grid-cols-[230px_minmax(0,1fr)] gap-6 items-start">
        <nav aria-label="Settings sections" className="surface-card p-2 flex lg:flex-col gap-1 overflow-x-auto">
          {SETTINGS_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium whitespace-nowrap transition-colors cursor-pointer text-left ${
                  active
                    ? 'bg-[#313131] text-[#F5F5F5]'
                    : 'text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#313131]/45'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F97316]' : 'text-[#8A8A8A]'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-6">
          {/* 1. GENERAL */}
          {activeTab === 'general' && (
            <section className="surface-card p-6 sm:p-7 space-y-6">
              <div>
                <h2 className="text-[18px] font-semibold text-[#F5F5F5]">General Workspace</h2>
                <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                  Switch between isolated Demo evaluation data and Live production telemetry.
                </p>
              </div>

              <div className="surface-inset p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-[14.5px] font-medium text-[#F5F5F5]">Operating Mode</div>
                  <p className="text-[13px] text-[#B3B3B3] mt-0.5">
                    Demo mode loads deterministic sample incidents; Live mode tracks only connected sources.
                  </p>
                </div>
                <div className="control-segment inline-flex p-1 rounded-xl gap-1 shrink-0 w-fit">
                  <button
                    type="button"
                    onClick={() => setOperatingMode('DEMO')}
                    className={`px-4 py-1.5 text-[13px] font-medium rounded-lg transition-colors cursor-pointer ${
                      operatingMode === 'DEMO' ? 'bg-[#313131] text-[#F97316]' : 'text-[#B3B3B3] hover:text-[#F5F5F5]'
                    }`}
                  >
                    Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => setOperatingMode('LIVE')}
                    className={`px-4 py-1.5 text-[13px] font-medium rounded-lg transition-colors cursor-pointer ${
                      operatingMode === 'LIVE' ? 'bg-[#313131] text-[#22C55E]' : 'text-[#B3B3B3] hover:text-[#F5F5F5]'
                    }`}
                  >
                    Live
                  </button>
                </div>
              </div>

              <div className="surface-inset p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-[14.5px] font-medium text-[#F5F5F5]">Reset Demo Dataset</div>
                  <p className="text-[13px] text-[#B3B3B3] mt-0.5">
                    Restore sample incidents and logs in Demo mode without affecting Live mode data.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetDemo}
                  disabled={resetting}
                  className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  {resetting ? 'Resetting...' : 'Reset Demo Data'}
                </button>
              </div>

              <div className="surface-inset p-4 text-[13px] font-mono text-[#B3B3B3] flex flex-wrap items-center justify-between gap-2">
                <span>Backend API Base URL</span>
                <span className="text-[#F97316]">{apiBaseUrl}</span>
              </div>
            </section>
          )}

          {/* 2. AI & AGENTS */}
          {activeTab === 'ai-agents' && (
            <section className="surface-card p-6 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-semibold text-[#F5F5F5]">AI Engine &amp; Autonomous Agents</h2>
                  <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                    Control HAWKEYE, the Adaptive Learning Agent, and verify Gemini backend connectivity.
                  </p>
                </div>
                <span className={`text-[13px] font-medium ${geminiConfigured ? 'text-[#22C55E]' : 'text-[#F97316]'}`}>
                  Gemini Server Key: {geminiConfigured ? 'Configured' : 'Not Set'}
                </span>
              </div>

              <div className="space-y-3">
                <ToggleRow
                  title="HAWKEYE Autonomous Debugging & Repair"
                  description="Master switch for automated Root Cause Analysis, AI Debugging, and authorized recovery."
                  checked={hawkeyeStatus?.enabled ?? true}
                  disabled={userRole === 'viewer'}
                  onChange={(next) => void toggleHawkeyeEnabled(next, true)}
                />
                <ToggleRow
                  title="Learning Agent (Adaptive Operational Memory)"
                  description="Continuously compare incoming incidents against historical SQLite recovery outcomes."
                  checked={learningDashboard?.config.enabled ?? true}
                  disabled={userRole === 'viewer'}
                  onChange={(next) => void toggleLearningAgentEnabled(next)}
                />
                <ToggleRow
                  title="Auto-Investigate New Incidents"
                  description="Automatically trigger HAWKEYE Stage 1 RCA when new critical incidents arrive."
                  checked={hawkeyeStatus?.config.autoInvestigateIncidents ?? false}
                  disabled={busyAction === 'autoInvestigateIncidents' || userRole === 'viewer'}
                  onChange={(next) => void handleUpdateHawkeyeToggleField('autoInvestigateIncidents', next)}
                />
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleTestGemini}
                  disabled={testingGemini}
                  className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-4.5 text-[13.5px] rounded-xl disabled:opacity-45 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {testingGemini ? 'Testing Gemini...' : 'Test Gemini Connectivity'}
                </button>
                {geminiTestMsg && <span className="text-[13px] font-mono text-[#F97316]">{geminiTestMsg}</span>}
              </div>
            </section>
          )}

          {/* 3. MONITORING */}
          {activeTab === 'monitoring' && (
            <section className="surface-card p-6 sm:p-7 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Monitoring &amp; Webhook Ingestion</h2>
                  <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                    Control real-time webhook collection and connect external telemetry streams.
                  </p>
                </div>
                <span
                  className={`text-[13px] font-medium ${
                    sseStatus === 'CONNECTED'
                      ? 'text-[#22C55E]'
                      : sseStatus === 'RECONNECTING'
                        ? 'text-[#F97316]'
                        : 'text-[#EF4444]'
                  }`}
                >
                  Stream: {sseStatus === 'CONNECTED' ? 'Connected' : sseStatus === 'RECONNECTING' ? 'Connection issue' : 'Disconnected'}
                </span>
              </div>

              <ToggleRow
                title="Live Monitoring Receiver"
                description="Accept incoming webhook error logs and stream live incident updates to connected dashboards."
                checked={settings?.monitoringActive ?? true}
                disabled={busyAction === 'monitoring'}
                onChange={(next) => void handleToggleMonitoringReceiver(next)}
              />

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[13.5px]">
                  <span className="font-medium text-[#D4D4D4]">Webhook Ingestion Example (curl)</span>
                  <button
                    type="button"
                    onClick={handleCopyCurl}
                    className="inline-flex items-center gap-1.5 text-[13px] text-[#F97316] hover:text-[#FB923C] cursor-pointer"
                  >
                    {copiedCurl ? <Check className="w-4 h-4 text-[#22C55E]" /> : <Copy className="w-4 h-4" />}
                    {copiedCurl ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="surface-inset p-4 text-[12.5px] font-mono text-[#D4D4D4] overflow-x-auto leading-relaxed">
                  {curlSnippet}
                </pre>
              </div>

              <div className="space-y-2.5">
                <div className="text-[13.5px] font-medium text-[#D4D4D4]">REST &amp; SSE Endpoints</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12.5px] font-mono">
                  {[
                    'POST /api/logs/ingest',
                    'POST /api/webhooks/logs',
                    'GET  /api/hawkeye/status',
                    'POST /api/hawkeye/run',
                    'GET  /api/learning/dashboard',
                    'GET  /api/stream (SSE)',
                  ].map((ep) => (
                    <div key={ep} className="surface-inset px-3.5 py-2.5 text-[#D4D4D4]">
                      {ep}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* 4. RECOVERY & SAFETY */}
          {activeTab === 'recovery-safety' && (
            <section className="surface-card p-6 sm:p-7 space-y-5">
              <div>
                <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Recovery &amp; Safety Guardrails</h2>
                <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                  Configure execution mode, rollback safeguards, and authorized website recovery boundaries.
                </p>
              </div>

              <div className="surface-inset p-4 space-y-2">
                <label htmlFor="settings-repair-mode" className="block text-[14px] font-medium text-[#F5F5F5]">
                  Default Repair Execution Mode
                </label>
                <p className="text-[13px] text-[#B3B3B3]">
                  Controls whether HAWKEYE suggests fixes, runs isolated sandbox verification, or permits staging/production deployment.
                </p>
                <select
                  id="settings-repair-mode"
                  value={settings?.defaultRepairMode ?? 'SANDBOX_AUTO_REPAIR'}
                  disabled={busyAction === 'settings' || userRole === 'viewer'}
                  onChange={(e) => void handleSaveSetting({ defaultRepairMode: e.target.value as RepairMode })}
                  className="w-full sm:w-80 h-10 px-3.5 mt-1 text-[13.5px] bg-[#292929] border border-[#383838] rounded-xl text-[#F5F5F5] focus:outline-none focus:border-[#F97316]"
                >
                  <option value="SUGGEST_ONLY">Suggest Only</option>
                  <option value="SANDBOX_AUTO_REPAIR">Sandbox Auto Repair</option>
                  <option value="STAGING_REPAIR">Staging Repair</option>
                  <option value="PRODUCTION_DEPLOYMENT">Production Deployment (Admin)</option>
                </select>
              </div>

              <ToggleRow
                title="Automatic Rollback on Health Failure"
                description="Automatically restore the snapshot backup if post-deploy verification checks degrade."
                checked={settings?.autoRollbackOnHealthFail ?? true}
                disabled={busyAction === 'settings' || userRole === 'viewer'}
                onChange={(next) => void handleSaveSetting({ autoRollbackOnHealthFail: next })}
              />

              <ToggleRow
                title="Auto-Repair Ownership-Verified Websites"
                description="Permit autonomous crash recovery only on verified websites with configured recovery webhooks."
                checked={hawkeyeStatus?.config.autoRepairAuthorizedWebsites ?? false}
                disabled={busyAction === 'autoRepairAuthorizedWebsites' || userRole === 'viewer'}
                onChange={(next) => void handleUpdateHawkeyeToggleField('autoRepairAuthorizedWebsites', next)}
              />
            </section>
          )}

          {/* 5. NOTIFICATIONS */}
          {activeTab === 'notifications' && (
            <section className="surface-card p-6 sm:p-7 space-y-5">
              <div>
                <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Notifications</h2>
                <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                  Control in-app incident and website health alert banners for your workspace.
                </p>
              </div>

              <div className="space-y-3">
                <ToggleRow
                  title="Critical Incident Alerts"
                  description="Display immediate alerts when critical production or service failures are detected."
                  checked={notifPrefs.criticalAlerts}
                  onChange={(v) => updateNotifPref('criticalAlerts', v)}
                />
                <ToggleRow
                  title="Website Health Degradation Alerts"
                  description="Notify when scheduled website monitors detect downtime or HTTP 5xx spikes."
                  checked={notifPrefs.websiteAlerts}
                  onChange={(v) => updateNotifPref('websiteAlerts', v)}
                />
                <ToggleRow
                  title="Recovery Completion Summaries"
                  description="Show toast confirmation after HAWKEYE completes sandbox verification or recovery."
                  checked={notifPrefs.recoverySummary}
                  onChange={(v) => updateNotifPref('recoverySummary', v)}
                />
              </div>

              <div className="surface-inset p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[14px] font-medium text-[#F5F5F5]">
                    Active Alert Queue ({notifications.length})
                  </div>
                  <p className="text-[13px] text-[#B3B3B3] mt-0.5">
                    Clear dismissed or acknowledged critical banners from this session.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={notifications.length === 0}
                  onClick={() => {
                    clearNotifications();
                    showToast('info', 'Cleared active session alerts.');
                  }}
                  className="btn-secondary-tactile h-9.5 px-4 text-[13px] font-medium rounded-xl disabled:opacity-40 cursor-pointer"
                >
                  Clear Alerts
                </button>
              </div>
            </section>
          )}

          {/* 6. DATABASE & STORAGE */}
          {activeTab === 'database-storage' && (
            <form onSubmit={handleSaveRetention} className="surface-card p-6 sm:p-7 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Database &amp; Storage</h2>
                  <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                    Manage SQLite Operational Memory backups and log retention thresholds.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleBackupSqlite}
                  disabled={busyAction === 'backup' || userRole === 'viewer'}
                  className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
                >
                  <HardDriveDownload className="w-4 h-4 text-[#F97316]" />
                  {busyAction === 'backup' ? 'Creating Backup...' : 'Create SQLite Backup'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="surface-inset p-4">
                  <div className="text-[12.5px] text-[#B3B3B3]">Operational Memory</div>
                  <div className="text-[22px] font-bold text-[#F5F5F5] tabular-nums mt-1">
                    {learningDashboard?.metrics.totalHistoricalIncidents ?? 0}
                  </div>
                  <div className="text-[12px] text-[#8A8A8A] mt-0.5">SQLite WAL records</div>
                </div>
                <div className="surface-inset p-4">
                  <div className="text-[12.5px] text-[#B3B3B3]">Last SQLite Backup</div>
                  <div className="text-[14px] font-medium text-[#F5F5F5] mt-2">
                    {learningDashboard?.backups?.[0]?.createdAt
                      ? new Date(learningDashboard.backups[0].createdAt).toLocaleString()
                      : 'No backup yet'}
                  </div>
                </div>
                <div className="surface-inset p-4">
                  <div className="text-[12.5px] text-[#B3B3B3]">Cloud Firestore Sync</div>
                  <div className={`text-[14px] font-medium mt-2 ${firestoreConnected ? 'text-[#22C55E]' : 'text-[#F97316]'}`}>
                    {firestoreConnected ? 'Connected' : 'Offline'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ret-days" className="block text-[13.5px] font-medium text-[#D4D4D4] mb-1.5">
                    SQLite Memory Retention (Days)
                  </label>
                  <input
                    id="ret-days"
                    type="number"
                    min={7}
                    max={3650}
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Math.max(7, Number(e.target.value) || 90))}
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] font-mono focus:outline-none focus:border-[#F97316]"
                  />
                </div>
                <div>
                  <label htmlFor="ret-records" className="block text-[13.5px] font-medium text-[#D4D4D4] mb-1.5">
                    Max Historical Memory Records
                  </label>
                  <input
                    id="ret-records"
                    type="number"
                    min={50}
                    max={50000}
                    value={retentionRecords}
                    onChange={(e) => setRetentionRecords(Math.max(50, Number(e.target.value) || 2000))}
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] font-mono focus:outline-none focus:border-[#F97316]"
                  />
                </div>
                <div>
                  <label htmlFor="ret-max-logs" className="block text-[13.5px] font-medium text-[#D4D4D4] mb-1.5">
                    Max Stored Error Logs
                  </label>
                  <input
                    id="ret-max-logs"
                    type="number"
                    min={50}
                    max={10000}
                    value={maxLogsDraft}
                    onChange={(e) => setMaxLogsDraft(Math.max(50, Number(e.target.value) || 500))}
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] font-mono focus:outline-none focus:border-[#F97316]"
                  />
                </div>
                <div>
                  <label htmlFor="ret-max-incidents" className="block text-[13.5px] font-medium text-[#D4D4D4] mb-1.5">
                    Max Active &amp; Archived Incidents
                  </label>
                  <input
                    id="ret-max-incidents"
                    type="number"
                    min={20}
                    max={5000}
                    value={maxIncidentsDraft}
                    onChange={(e) => setMaxIncidentsDraft(Math.max(20, Number(e.target.value) || 200))}
                    className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] font-mono focus:outline-none focus:border-[#F97316]"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={busyAction === 'retention' || userRole === 'viewer'}
                  className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-5 text-[13.5px] rounded-xl disabled:opacity-45 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {busyAction === 'retention' ? 'Saving...' : 'Save Retention Policies'}
                </button>
              </div>
            </form>
          )}

          {/* 7. SECURITY */}
          {activeTab === 'security' && (
            <div className="space-y-6">
              <section className="surface-card p-6 sm:p-7 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[18px] font-semibold text-[#F5F5F5]">Authentication &amp; Access Control</h2>
                    <p className="text-[13.5px] text-[#B3B3B3] mt-1">
                      Firebase Authentication and role-based permissions for recovery approvals and production deployment.
                    </p>
                  </div>
                  <SemanticStatusBadge
                    status={firestoreConnected ? 'operational' : 'unknown'}
                    label={firestoreConnected ? 'Firestore · Operational' : 'Firestore · No Data'}
                  />
                </div>

                {user ? (
                  <div className="surface-inset p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <SentinelLogo variant="mark" size={34} />
                      <div className="min-w-0">
                        <div className="text-[15px] font-medium text-[#F5F5F5] truncate">{user.displayName ?? user.email}</div>
                        <div className="text-[13px] text-[#B3B3B3] mt-0.5 truncate">
                          {user.email} · Role: <span className="text-[#22C55E] font-mono uppercase">{userRole}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={signOutUser}
                      className="btn-secondary-tactile h-10 inline-flex items-center gap-2 px-4 text-[13.5px] font-medium rounded-xl whitespace-nowrap cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      Sign Out
                    </button>
                  </div>
                ) : (
                  <div className="surface-inset p-6 space-y-4">
                    <SentinelLogo variant="login" subtitle="Sign in to authorize Live Mode operations" />
                    <p className="text-[13.5px] text-[#D4D4D4] leading-relaxed max-w-xl">
                      Sign in with Google via Firebase Authentication to sync incidents to Cloud Firestore and authorize Live mode repairs in SENTINEL.
                    </p>
                    <button
                      type="button"
                      onClick={signInWithGoogle}
                      className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-4.5 text-[13.5px] rounded-xl cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      Sign in with Google
                    </button>
                  </div>
                )}

                {operatingMode === 'DEMO' && !user && (
                  <div className="surface-inset p-4 space-y-2">
                    <label htmlFor="demo-role-select" className="block text-[13.5px] font-medium text-[#F5F5F5]">
                      Demo Mode RBAC Role Simulator
                    </label>
                    <select
                      id="demo-role-select"
                      value={userRole}
                      onChange={(e) => setDemoRole(e.target.value as 'admin' | 'engineer' | 'viewer')}
                      className="w-full h-10 px-3.5 text-[13.5px] bg-[#292929] border border-[#383838] rounded-xl text-[#F5F5F5] focus:outline-none focus:border-[#F97316]"
                    >
                      <option value="admin">Admin — Approve, apply staging, authorize production, rollback</option>
                      <option value="engineer">Engineer — Analyze, test, approve, apply staging (production blocked)</option>
                      <option value="viewer">Viewer — Read-only access (mutations blocked)</option>
                    </select>
                  </div>
                )}
              </section>

              {/* Audit Trail */}
              <section className="surface-card overflow-hidden">
                <div className="px-6 py-4 border-b border-[#383838]">
                  <h3 className="text-[16px] font-semibold text-[#F5F5F5]">
                    Security &amp; Operations Audit Trail ({operatingMode} Mode)
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-[#383838] text-[#B3B3B3] bg-[#1A1A1A]/70">
                        <th className="py-3 px-4 font-medium">Timestamp</th>
                        <th className="py-3 px-4 font-medium">Actor</th>
                        <th className="py-3 px-4 font-medium">Action</th>
                        <th className="py-3 px-4 font-medium">Target</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                        <th className="py-3 px-4 font-medium">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#383838]">
                      {auditLogs.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#B3B3B3]">
                            No audit events recorded yet.
                          </td>
                        </tr>
                      ) : (
                        auditLogs.slice(0, 20).map((ev) => (
                          <tr key={ev.id} className="hover:bg-[#313131]/50">
                            <td className="py-3 px-4 font-mono text-[12px] text-[#B3B3B3] whitespace-nowrap tabular-nums">
                              {new Date(ev.timestamp).toLocaleString()}
                            </td>
                            <td className="py-3 px-4 font-mono text-[#D4D4D4] whitespace-nowrap">{ev.actor}</td>
                            <td className="py-3 px-4 font-mono text-[#F97316] whitespace-nowrap">{ev.action}</td>
                            <td className="py-3 px-4 font-mono text-[#B3B3B3] whitespace-nowrap">{ev.targetId}</td>
                            <td className="py-3 px-4 font-mono whitespace-nowrap">
                              <span className={ev.status === 'SUCCESS' ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                                {ev.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-[#D4D4D4]">{ev.details}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
