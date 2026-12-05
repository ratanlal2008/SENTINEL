import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Globe,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type {
  AuthorizedRecoveryOperation,
  AuthorizedWebsiteConfig,
  WebsiteInvestigationReport,
} from '../shared/types';
import { getWebsiteStatusStyle } from './chat/WebsiteReportCard';

const RECOVERY_OPERATIONS: Array<{ id: AuthorizedRecoveryOperation; label: string }> = [
  { id: 'RESTART_SERVICE', label: 'Restart Service' },
  { id: 'RESTART_CONTAINER', label: 'Restart Container' },
  { id: 'ROLLBACK_DEPLOYMENT', label: 'Rollback Deployment' },
  { id: 'CLEAR_CACHE', label: 'Clear Cache' },
  { id: 'RESTORE_CONFIGURATION', label: 'Restore Configuration' },
  { id: 'SCALE_INSTANCE', label: 'Scale Instance' },
  { id: 'TRIGGER_RECOVERY_WEBHOOK', label: 'Trigger Recovery Webhook' },
  { id: 'CREATE_GITHUB_FIX_BRANCH', label: 'Create GitHub Fix Branch' },
];

export const AuthorizedWebsitesPanel: React.FC = () => {
  const { operatingMode, dataRevision, bumpRevision, showToast } = useSentinel();

  const [websites, setWebsites] = useState<AuthorizedWebsiteConfig[]>([]);
  const [recentScans, setRecentScans] = useState<WebsiteInvestigationReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [registerBusy, setRegisterBusy] = useState(false);

  // Registration form state
  const [urlInput, setUrlInput] = useState('');
  const [verificationMethod, setVerificationMethod] = useState<'DNS_TXT' | 'HTTP_WELL_KNOWN' | 'INFRA_INTEGRATION'>(
    'HTTP_WELL_KNOWN'
  );
  const [targetInfra, setTargetInfra] = useState('');
  const [recoveryEndpointUrl, setRecoveryEndpointUrl] = useState('');
  const [rollbackEndpointUrl, setRollbackEndpointUrl] = useState('');
  const [recoverySecret, setRecoverySecret] = useState('');
  const [selectedOps, setSelectedOps] = useState<AuthorizedRecoveryOperation[]>([
    'RESTART_SERVICE',
    'CLEAR_CACHE',
    'TRIGGER_RECOVERY_WEBHOOK',
  ]);
  const [formBanner, setFormBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [sitesRes, scansRes] = await Promise.all([
        sentinelApi.getAuthorizedWebsites(operatingMode),
        sentinelApi.getWebsiteScanHistory({ mode: operatingMode }),
      ]);
      setWebsites(sitesRes.items);
      setRecentScans(scansRes.items.slice(0, 12));
    } catch (err) {
      setFormBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to load authorized websites.',
      });
    } finally {
      setLoading(false);
    }
  }, [operatingMode]);

  useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const toggleOp = (op: AuthorizedRecoveryOperation) => {
    setSelectedOps((prev) => (prev.includes(op) ? prev.filter((o) => o !== op) : [...prev, op]));
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setRegisterBusy(true);
    setFormBanner(null);
    try {
      const res = await sentinelApi.registerAuthorizedWebsite({
        url: urlInput.trim(),
        mode: operatingMode,
        verificationMethod,
        targetInfrastructure: targetInfra.trim() || 'Authorized Web Infrastructure',
        recoveryEndpointUrl: recoveryEndpointUrl.trim(),
        rollbackEndpointUrl: rollbackEndpointUrl.trim(),
        recoverySecret: recoverySecret.trim() || undefined,
        allowedOperations: selectedOps,
        autoRepairEnabled: false,
      });
      setUrlInput('');
      setRecoveryEndpointUrl('');
      setRollbackEndpointUrl('');
      setRecoverySecret('');
      setFormBanner({
        type: 'success',
        message: `Registered ${res.website.hostname}. ${res.verificationInstructions}`,
      });
      showToast('success', `Registered ${res.website.hostname}. Complete ownership verification to enable auto-repair.`);
      bumpRevision();
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to register website.';
      setFormBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleVerifyOwnership = async (site: AuthorizedWebsiteConfig) => {
    setBusyId(`verify-${site.id}`);
    setFormBanner(null);
    try {
      const res = await sentinelApi.verifyAuthorizedWebsite(site.id);
      setFormBanner({
        type: res.verified ? 'success' : 'error',
        message: res.details,
      });
      showToast(res.verified ? 'success' : 'error', res.details);
      bumpRevision();
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ownership verification failed.';
      setFormBanner({ type: 'error', message: msg });
      showToast('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAutoRepair = async (site: AuthorizedWebsiteConfig) => {
    setBusyId(`policy-${site.id}`);
    try {
      const res = await sentinelApi.updateAuthorizedWebsite(site.id, {
        autoRepairEnabled: !site.autoRepairEnabled,
      });
      showToast(
        'info',
        res.website.autoRepairEnabled
          ? `Autonomous Crash Recovery enabled for ${site.hostname} (Malware & Spam remain strictly detection-only).`
          : `Autonomous Crash Recovery paused for ${site.hostname}.`
      );
      bumpRevision();
      await loadData();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update auto-repair policy.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleMonitoring = async (site: AuthorizedWebsiteConfig) => {
    setBusyId(`monitor-${site.id}`);
    try {
      const res = await sentinelApi.toggleWebsiteMonitoring(site.id, !site.monitoringEnabled, site.monitoringIntervalSec);
      showToast(
        'info',
        res.website.monitoringEnabled
          ? `Scheduled real-time monitoring started for ${site.hostname} (every ${res.website.monitoringIntervalSec}s).`
          : `Scheduled monitoring stopped for ${site.hostname}.`
      );
      bumpRevision();
      await loadData();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to toggle website monitoring.');
    } finally {
      setBusyId(null);
    }
  };

  const handleScanNow = async (site: AuthorizedWebsiteConfig) => {
    setBusyId(`scan-${site.id}`);
    try {
      const res = await sentinelApi.scanWebsiteUrl(site.url, operatingMode);
      showToast(
        res.report.overallStatus === 'Healthy' || res.report.overallStatus === 'Repaired' ? 'success' : 'info',
        `${site.hostname} scan complete: ${res.report.overallStatus} (HTTP ${res.report.http.statusCode ?? 'N/A'})`
      );
      bumpRevision();
      await loadData();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Live website scan failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (site: AuthorizedWebsiteConfig) => {
    setBusyId(`delete-${site.id}`);
    try {
      await sentinelApi.deleteAuthorizedWebsite(site.id);
      showToast('info', `Removed ${site.hostname} from authorized websites.`);
      bumpRevision();
      await loadData();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to delete authorized website.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRollbackRecovery = async (siteId: string, scanId: string) => {
    setBusyId(`rollback-${scanId}`);
    try {
      const res = await sentinelApi.rollbackWebsiteRecovery(
        siteId,
        `Manual operator rollback from HAWKEYE Authorized Websites panel for scan ${scanId}`,
        scanId
      );
      showToast(res.rolledBack ? 'success' : 'error', res.details);
      bumpRevision();
      await loadData();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Rollback request failed.');
    } finally {
      setBusyId(null);
    }
  };

  const crashRecoveryScans = recentScans.filter(
    (s) => s.autoRepairExecution.executed || s.autoRepairExecution.repairStatus === 'AUTHORIZATION_REQUIRED'
  );

  return (
    <div className="space-y-5" data-testid="authorized-websites-panel">
      {/* Separation-of-Duties Policy Callout */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-lg p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-slate-100">Website Crashes &amp; Availability Failures</div>
            <p className="text-slate-400 mt-0.5 leading-relaxed">
              Automatically routed to HAWKEYE ONLY when HAWKEYE is enabled, domain ownership is verified, autonomous recovery is enabled, and an authorized infrastructure operation is configured.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-slate-100">Malware &amp; Spam Findings (Strictly Detection-Only)</div>
            <p className="text-slate-400 mt-0.5 leading-relaxed">
              Malware and Spam agents are permanently blocked from triggering autonomous repairs, modifying files, or editing website content. They report verified findings for human security review only.
            </p>
          </div>
        </div>
      </div>

      {formBanner && (
        <div
          role={formBanner.type === 'error' ? 'alert' : 'status'}
          className={`rounded-lg px-4 py-3 text-xs border flex items-start justify-between gap-3 ${
            formBanner.type === 'error'
              ? 'bg-red-950/40 border-red-500/40 text-red-200'
              : formBanner.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                : 'bg-sky-950/40 border-sky-500/40 text-sky-200'
          }`}
        >
          <span className="leading-relaxed">{formBanner.message}</span>
          <button
            type="button"
            onClick={() => setFormBanner(null)}
            className="text-xs underline opacity-80 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Register Authorized Website Form */}
      <form onSubmit={handleRegister} className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Register Website for Verified Ownership &amp; Crash Recovery</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Unverified websites remain read-only external scans. Verify ownership via DNS TXT, well-known token file, or connected infrastructure.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="auth-site-url">
              Website URL *
            </label>
            <input
              id="auth-site-url"
              type="url"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://yourdomain.com"
              className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="auth-verify-method">
              Ownership Verification Method
            </label>
            <select
              id="auth-verify-method"
              value={verificationMethod}
              onChange={(e) =>
                setVerificationMethod(e.target.value as 'DNS_TXT' | 'HTTP_WELL_KNOWN' | 'INFRA_INTEGRATION')
              }
              className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
            >
              <option value="HTTP_WELL_KNOWN">HTTP /.well-known/sentinel-verify.txt</option>
              <option value="DNS_TXT">DNS TXT Record Verification</option>
              <option value="INFRA_INTEGRATION">Connected Infrastructure Integration</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="auth-target-infra">
              Target Infrastructure Label
            </label>
            <input
              id="auth-target-infra"
              type="text"
              value={targetInfra}
              onChange={(e) => setTargetInfra(e.target.value)}
              placeholder="e.g. Cloud Run Production / Kubernetes"
              className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="auth-recovery-url">
              Recovery Action Webhook URL (optional)
            </label>
            <input
              id="auth-recovery-url"
              type="url"
              value={recoveryEndpointUrl}
              onChange={(e) => setRecoveryEndpointUrl(e.target.value)}
              placeholder="https://ops.yourdomain.com/sentinel/recover"
              className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="auth-rollback-url">
              Rollback Webhook URL (optional)
            </label>
            <input
              id="auth-rollback-url"
              type="url"
              value={rollbackEndpointUrl}
              onChange={(e) => setRollbackEndpointUrl(e.target.value)}
              placeholder="https://ops.yourdomain.com/sentinel/rollback"
              className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="auth-recovery-secret">
              Webhook Signing Secret (stored server-side only)
            </label>
            <input
              id="auth-recovery-secret"
              type="password"
              value={recoverySecret}
              onChange={(e) => setRecoverySecret(e.target.value)}
              placeholder="Bearer token / HMAC secret"
              className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
            />
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-400 mb-2">Pre-Approved Autonomous Crash Recovery Operations</div>
          <div className="flex flex-wrap gap-2">
            {RECOVERY_OPERATIONS.map((op) => {
              const checked = selectedOps.includes(op.id);
              return (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => toggleOp(op.id)}
                  className={`px-2.5 py-1.5 rounded-md border text-xs transition-colors ${
                    checked
                      ? 'bg-sky-500/20 border-sky-500/45 text-sky-200'
                      : 'bg-[#090F1D] border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {op.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={registerBusy || !urlInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white transition-colors"
          >
            {registerBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Register Authorized Website
          </button>
        </div>
      </form>

      {/* Registered Websites List */}
      <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Registered Websites ({websites.length})</h2>
            <p className="text-xs text-slate-400">
              Manage real ownership verification, autonomous crash recovery policy, and scheduled health probes
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="p-6 text-xs text-slate-400">Loading authorized websites...</div>
        ) : websites.length === 0 ? (
          <div className="p-6 text-xs text-slate-400">
            No websites registered yet in {operatingMode} mode. Register a website above to verify domain ownership and configure authorized crash recovery.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {websites.map((site) => {
              const lastStyle = site.lastStatus ? getWebsiteStatusStyle(site.lastStatus) : null;
              return (
                <div key={site.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Globe className="w-4 h-4 text-sky-400 shrink-0" />
                        <span className="font-mono text-sm font-semibold text-slate-100">{site.url}</span>
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                            site.ownershipStatus === 'VERIFIED'
                              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                              : 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {site.ownershipStatus}
                        </span>
                        {site.lastStatus && lastStyle && (
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[10px] border ${lastStyle.bg} ${lastStyle.border} ${lastStyle.text}`}
                          >
                            {site.lastStatus}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 font-mono">
                        Infra: {site.targetInfrastructure} · Method: {site.verificationMethod}
                        {site.lastCheckedAt ? ` · Last Checked: ${new Date(site.lastCheckedAt).toLocaleString()}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleScanNow(site)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 disabled:opacity-50"
                      >
                        {busyId === `scan-${site.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-sky-400" />
                        )}
                        Scan Now
                      </button>

                      {site.ownershipStatus !== 'VERIFIED' && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleVerifyOwnership(site)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                        >
                          {busyId === `verify-${site.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          Verify Ownership
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busyId !== null || site.ownershipStatus !== 'VERIFIED'}
                        onClick={() => void handleToggleAutoRepair(site)}
                        title={
                          site.ownershipStatus !== 'VERIFIED'
                            ? 'Verify domain ownership before enabling autonomous crash recovery'
                            : 'Toggle autonomous crash recovery policy'
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border disabled:opacity-40 ${
                          site.autoRepairEnabled
                            ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Auto-Repair: {site.autoRepairEnabled ? 'ON' : 'OFF'}
                      </button>

                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleToggleMonitoring(site)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border disabled:opacity-50 ${
                          site.monitoringEnabled
                            ? 'bg-sky-950/50 border-sky-500/40 text-sky-300'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        <Activity className="w-3.5 h-3.5" />
                        Monitor: {site.monitoringEnabled ? `${site.monitoringIntervalSec}s` : 'OFF'}
                      </button>

                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleDelete(site)}
                        aria-label={`Remove ${site.hostname}`}
                        className="p-1.5 rounded bg-slate-800 hover:bg-red-950/60 border border-slate-700 text-slate-400 hover:text-red-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Verification Token Instructions */}
                  <div className="p-3 rounded bg-[#090F1D] border border-slate-800 text-xs space-y-1">
                    <div className="font-mono text-[11px] text-sky-300">
                      Verification Token: <span className="text-slate-100 select-all">{site.verificationToken}</span>
                    </div>
                    {site.ownershipStatus !== 'VERIFIED' ? (
                      <div className="text-slate-400">
                        {site.verificationMethod === 'DNS_TXT'
                          ? `Add a DNS TXT record containing "sentinel-verify=${site.verificationToken}" on ${site.hostname} or _sentinel.${site.hostname}, then click Verify Ownership.`
                          : site.verificationMethod === 'HTTP_WELL_KNOWN'
                            ? `Host "${site.verificationToken}" at ${site.origin}/.well-known/sentinel-verify.txt, then click Verify Ownership.`
                            : 'Connect a supported cloud/server integration under Integrations or configure a recovery endpoint, then click Verify Ownership.'}
                      </div>
                    ) : (
                      <div className="text-emerald-300">
                        Verified at {site.verifiedAt ? new Date(site.verifiedAt).toLocaleString() : 'N/A'} — {site.verificationDetails}
                      </div>
                    )}
                    <div className="text-[11px] font-mono text-slate-500">
                      Allowed Crash Operations: {site.allowedOperations.join(', ') || 'None'} · Recovery Webhook:{' '}
                      {site.recoveryEndpointUrl || 'Not configured'} {site.hasRecoverySecret ? '(Secret stored)' : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Website Crash Recovery Executions */}
      {crashRecoveryScans.length > 0 && (
        <section className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800">
            <h2 className="text-sm font-semibold text-slate-100">Website Crash Recovery Executions</h2>
            <p className="text-xs text-slate-400">
              Real execution log of autonomous crash recovery operations and post-repair live verification probes
            </p>
          </div>
          <div className="divide-y divide-slate-800/80">
            {crashRecoveryScans.map((scan) => (
              <div key={scan.scanId} className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-sky-300 font-semibold">{scan.websiteUrl}</span>
                    <span className="text-slate-500">{scan.scanId}</span>
                    <span className="text-amber-300">{scan.autoRepairExecution.repairStatus}</span>
                  </div>
                  <div className="text-slate-300">
                    {scan.autoRepairExecution.executed
                      ? `${scan.autoRepairExecution.authorizedOperation}: ${scan.autoRepairExecution.executionOutput}`
                      : scan.autoRepairExecution.skippedReason}
                  </div>
                  {scan.autoRepairExecution.verificationResult && (
                    <div className="text-[11px] text-emerald-300">
                      Recovery Verification: {scan.autoRepairExecution.verificationResult.details}
                    </div>
                  )}
                </div>

                {scan.autoRepairExecution.executed &&
                  scan.autoRepairExecution.authorizedWebsiteId &&
                  scan.autoRepairExecution.rollbackStatus === 'AVAILABLE' && (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() =>
                        void handleRollbackRecovery(scan.autoRepairExecution.authorizedWebsiteId!, scan.scanId)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-red-700 hover:bg-red-600 text-white font-medium shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Roll Back Recovery
                    </button>
                  )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
