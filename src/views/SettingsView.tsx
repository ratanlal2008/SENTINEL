import React, { useEffect, useState } from 'react';
import { Check, Copy, LogIn, LogOut, RotateCcw, ShieldCheck } from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { AuditEvent, RepairMode } from '../shared/types';
import { persistSettingsToFirestore } from '../lib/firestoreSync';

export const SettingsView: React.FC = () => {
  const {
    operatingMode,
    setOperatingMode,
    settings,
    refreshSettings,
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

  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestMsg, setGeminiTestMsg] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    sentinelApi
      .getAuditLogs(operatingMode)
      .then((res) => setAuditLogs(res.items))
      .catch(() => undefined);
  }, [operatingMode, dataRevision]);

  const handleSaveSetting = async (patch: Partial<{ defaultRepairMode: RepairMode; autoRollbackOnHealthFail: boolean; retentionMaxLogs: number }>) => {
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
      showToast('success', 'Demo dataset restored cleanly (Live Mode data untouched).');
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
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80">
        <h1 className="text-2xl font-bold text-slate-100 tracking-tight">Settings, Security &amp; API Reference</h1>
        <p className="text-sm text-slate-400 mt-1">
          Manage Firebase Authentication, role-based access control, Demo/Live mode, repair safety policies, and external REST/SSE consumption.
        </p>
      </div>

      {/* Auth & RBAC + Engine Connectivity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Firebase Authentication &amp; RBAC</h2>
            <span className={`font-mono text-xs ${firestoreConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
              Firestore: {firestoreConnected ? 'CONNECTED' : 'OFFLINE'}
            </span>
          </div>

          {user ? (
            <div className="p-4 bg-[#090F1D] border border-slate-800 rounded-md flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-100 truncate">{user.displayName ?? user.email}</div>
                <div className="text-xs font-mono text-slate-400 truncate">
                  {user.email} · Role: <span className="text-emerald-400 uppercase">{userRole}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={signOutUser}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="p-4 bg-[#090F1D] border border-slate-800 rounded-md space-y-3">
              <p className="text-xs text-slate-300">
                Sign in with Google via Firebase Authentication to persist incidents and verified fix history to Cloud Firestore and authorize LIVE mode production repairs.
              </p>
              <button
                type="button"
                onClick={signInWithGoogle}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in with Google
              </button>
            </div>
          )}

          {operatingMode === 'DEMO' && !user && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <label htmlFor="demo-role-select" className="block text-xs font-medium text-slate-300">
                Demo Mode RBAC Role Simulator (for testing approval &amp; production gates)
              </label>
              <select
                id="demo-role-select"
                value={userRole}
                onChange={(e) => setDemoRole(e.target.value as 'admin' | 'engineer' | 'viewer')}
                className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
              >
                <option value="admin">Admin (can approve, apply staging, authorize production, rollback)</option>
                <option value="engineer">Engineer (can analyze, test, approve, apply staging — production blocked)</option>
                <option value="viewer">Viewer (read-only — approval and rollback blocked)</option>
              </select>
            </div>
          )}
        </section>

        {/* Operational Guardrails & AI Engine Status */}
        <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">AI Engine &amp; Safety Guardrails</h2>
            <span className={`font-mono text-xs ${geminiConfigured ? 'text-emerald-400' : 'text-amber-400'}`}>
              Gemini Server Key: {geminiConfigured ? 'CONFIGURED' : 'NOT SET'}
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-200">Operating Mode</div>
                <div className="text-[11px] text-slate-400">Isolates sample data from real production telemetry</div>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#090F1D] rounded border border-slate-800">
                <button
                  type="button"
                  onClick={() => setOperatingMode('DEMO')}
                  className={`px-3 py-1 text-xs rounded ${operatingMode === 'DEMO' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'}`}
                >
                  DEMO
                </button>
                <button
                  type="button"
                  onClick={() => setOperatingMode('LIVE')}
                  className={`px-3 py-1 text-xs rounded ${operatingMode === 'LIVE' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'}`}
                >
                  LIVE
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-200">Automatic Rollback on Health Failure</div>
                <div className="text-[11px] text-slate-400">Triggers backup restore if post-deploy telemetry degrades</div>
              </div>
              <input
                type="checkbox"
                checked={settings?.autoRollbackOnHealthFail ?? true}
                onChange={(e) => handleSaveSetting({ autoRollbackOnHealthFail: e.target.checked })}
                aria-label="Enable automatic rollback on health failure"
                className="w-4 h-4 rounded border-slate-600 bg-[#090F1D]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={handleTestGemini}
                disabled={testingGemini}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {testingGemini ? 'Testing Gemini...' : 'Test Gemini Connectivity'}
              </button>
              <button
                type="button"
                onClick={handleResetDemo}
                disabled={resetting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-md"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {resetting ? 'Resetting...' : 'Reset Demo Dataset'}
              </button>
            </div>
            {geminiTestMsg && <p className="text-xs font-mono text-cyan-300">{geminiTestMsg}</p>}
          </div>
        </section>
      </div>

      {/* External API Documentation for Antigravity IDE / External Consumers */}
      <section className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">External REST &amp; SSE API Reference</h2>
            <p className="text-xs text-slate-400">Consume Project Sentinel&apos;s AI debugging backend from any external React or Antigravity IDE frontend.</p>
          </div>
          <span className="font-mono text-xs text-sky-400">Base URL: {apiBaseUrl}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
          {[
            'POST /api/logs/ingest — Monitoring & Error Detection Agents',
            'POST /api/webhooks/logs — Real-time webhook log receiver',
            'GET  /api/hawkeye/status — HAWKEYE live state, stages & metrics',
            'POST /api/hawkeye/toggle — Real backend HAWKEYE enable/disable',
            'PATCH /api/hawkeye/config — Persisted HAWKEYE operational settings',
            'POST /api/hawkeye/run — Unified HAWKEYE RCA -> Debug -> Repair',
            'POST /api/fixes/:id/test — Recovery Verification Sandbox Tests',
            'POST /api/fixes/:id/approve — Human Approval Gate',
            'POST /api/fixes/:id/rollback — Controlled Backup Restore',
            'GET  /api/stream — Real-Time Server-Sent Events (SSE)',
          ].map((ep) => (
            <div key={ep} className="px-3 py-2 bg-[#090F1D] border border-slate-800 rounded text-slate-300">
              {ep}
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Example Webhook Integration (curl)</span>
            <button
              type="button"
              onClick={handleCopyCurl}
              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
            >
              {copiedCurl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCurl ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="p-3.5 text-xs font-mono bg-[#090F1D] border border-slate-800 rounded text-slate-300 overflow-x-auto">
            {curlSnippet}
          </pre>
        </div>
      </section>

      {/* Audit Trail */}
      <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">Security &amp; Operations Audit Trail ({operatingMode} Mode)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 bg-[#0B1222]">
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-4 font-medium">Actor</th>
                <th className="py-2.5 px-4 font-medium">Action</th>
                <th className="py-2.5 px-4 font-medium">Target</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">No audit events recorded yet.</td>
                </tr>
              ) : (
                auditLogs.slice(0, 20).map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(ev.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300 whitespace-nowrap">{ev.actor}</td>
                    <td className="py-2.5 px-4 font-mono text-sky-300 whitespace-nowrap">{ev.action}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">{ev.targetId}</td>
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                      <span className={ev.status === 'SUCCESS' ? 'text-emerald-400' : 'text-red-400'}>{ev.status}</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{ev.details}</td>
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
