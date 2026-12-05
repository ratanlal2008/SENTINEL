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
    <div className="space-y-6" data-testid="authorized-websites-panel">
      {/* Separation-of-Duties Policy Callout */}
      <div className="surface-card p-5 grid grid-cols-1 md:grid-cols-2 gap-5 text-[13.5px]">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-4.5 h-4.5 text-[#22C55E] shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-[#F5F5F5]">Website Crashes &amp; Availability Failures</div>
            <p className="text-[#B3B3B3] mt-1 leading-relaxed">
              Routed to HAWKEYE only when HAWKEYE is enabled, domain ownership is verified, autonomous recovery is enabled, and an authorized operation is configured.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-4.5 h-4.5 text-[#F97316] shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-[#F5F5F5]">Malware &amp; Spam Findings (Detection-Only)</div>
            <p className="text-[#B3B3B3] mt-1 leading-relaxed">
              Malware and Spam agents are permanently blocked from triggering autonomous repairs or modifying website content. They report verified findings for human review only.
            </p>
          </div>
        </div>
      </div>

      {formBanner && (
        <div
          role={formBanner.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-5 py-3.5 text-[13.5px] border flex items-start justify-between gap-3 ${
            formBanner.type === 'error'
              ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#EF4444]'
              : formBanner.type === 'success'
                ? 'bg-[#22C55E]/10 border-[#22C55E]/35 text-[#22C55E]'
                : 'bg-[#F97316]/10 border-[#F97316]/30 text-[#F5F5F5]'
          }`}
        >
          <span className="leading-relaxed">{formBanner.message}</span>
          <button
            type="button"
            onClick={() => setFormBanner(null)}
            className="text-[13px] underline opacity-80 hover:opacity-100 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Register Authorized Website Form */}
      <form onSubmit={handleRegister} className="surface-card p-6 space-y-5">
        <div>
          <h2 className="text-[17px] font-semibold text-[#F5F5F5]">
            Register Website for Verified Ownership &amp; Crash Recovery
          </h2>
          <p className="text-[13.5px] text-[#B3B3B3] mt-1">
            Unverified websites remain read-only external scans. Verify ownership via DNS TXT, well-known file, or connected infrastructure.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5" htmlFor="auth-site-url">
              Website URL *
            </label>
            <input
              id="auth-site-url"
              type="url"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://yourdomain.com"
              className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:border-[#F97316] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5" htmlFor="auth-verify-method">
              Verification Method
            </label>
            <select
              id="auth-verify-method"
              value={verificationMethod}
              onChange={(e) =>
                setVerificationMethod(e.target.value as 'DNS_TXT' | 'HTTP_WELL_KNOWN' | 'INFRA_INTEGRATION')
              }
              className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] focus:border-[#F97316] focus:outline-none"
            >
              <option value="HTTP_WELL_KNOWN">HTTP /.well-known/sentinel-verify.txt</option>
              <option value="DNS_TXT">DNS TXT Record Verification</option>
              <option value="INFRA_INTEGRATION">Connected Infrastructure Integration</option>
            </select>
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5" htmlFor="auth-target-infra">
              Target Infrastructure Label
            </label>
            <input
              id="auth-target-infra"
              type="text"
              value={targetInfra}
              onChange={(e) => setTargetInfra(e.target.value)}
              placeholder="e.g. Cloud Run Production"
              className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:border-[#F97316] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5" htmlFor="auth-recovery-url">
              Recovery Action Webhook (optional)
            </label>
            <input
              id="auth-recovery-url"
              type="url"
              value={recoveryEndpointUrl}
              onChange={(e) => setRecoveryEndpointUrl(e.target.value)}
              placeholder="https://ops.yourdomain.com/sentinel/recover"
              className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:border-[#F97316] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5" htmlFor="auth-rollback-url">
              Rollback Webhook (optional)
            </label>
            <input
              id="auth-rollback-url"
              type="url"
              value={rollbackEndpointUrl}
              onChange={(e) => setRollbackEndpointUrl(e.target.value)}
              placeholder="https://ops.yourdomain.com/sentinel/rollback"
              className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:border-[#F97316] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5" htmlFor="auth-recovery-secret">
              Webhook Secret (server-side only)
            </label>
            <input
              id="auth-recovery-secret"
              type="password"
              value={recoverySecret}
              onChange={(e) => setRecoverySecret(e.target.value)}
              placeholder="Bearer token / HMAC secret"
              className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:border-[#F97316] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <div className="text-[13px] font-medium text-[#D4D4D4] mb-2">Pre-Approved Autonomous Recovery Operations</div>
          <div className="flex flex-wrap gap-2">
            {RECOVERY_OPERATIONS.map((op) => {
              const checked = selectedOps.includes(op.id);
              return (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => toggleOp(op.id)}
                  className={`px-3 py-2 rounded-xl border text-[13px] font-medium transition-colors cursor-pointer ${
                    checked
                      ? 'bg-[#F97316]/14 border-[#F97316]/40 text-[#F5F5F5]'
                      : 'bg-[#1A1A1A] border-[#383838] text-[#B3B3B3] hover:text-[#F5F5F5]'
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
            className="btn-primary-tactile h-10 inline-flex items-center gap-2 px-5 rounded-xl text-[13.5px] disabled:opacity-45 cursor-pointer"
          >
            {registerBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Register Authorized Website
          </button>
        </div>
      </form>

      {/* Registered Websites List */}
      <section className="surface-card overflow-hidden">
        <div className="px-6 py-4 border-b border-[#383838] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#F5F5F5]">Registered Websites ({websites.length})</h2>
            <p className="text-[13px] text-[#B3B3B3] mt-0.5">
              Manage domain ownership verification, crash recovery policies, and scheduled health probes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="btn-secondary-tactile h-9 inline-flex items-center gap-2 px-3.5 text-[13px] font-medium rounded-xl cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="p-6 text-[13.5px] text-[#B3B3B3]">Loading authorized websites...</div>
        ) : websites.length === 0 ? (
          <div className="p-8 text-center text-[14px] text-[#B3B3B3]">
            No websites registered yet in {operatingMode} mode. Register a website above to verify domain ownership.
          </div>
        ) : (
          <div className="divide-y divide-[#383838]">
            {websites.map((site) => {
              const lastStyle = site.lastStatus ? getWebsiteStatusStyle(site.lastStatus) : null;
              return (
                <div key={site.id} className="p-5 sm:p-6 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <Globe className="w-4 h-4 text-[#F97316] shrink-0" />
                        <span className="font-mono text-[14.5px] font-semibold text-[#F5F5F5]">{site.url}</span>
                        <span className="text-[#8A8A8A]">·</span>
                        <span
                          className={`text-[12.5px] font-medium ${
                            site.ownershipStatus === 'VERIFIED' ? 'text-[#22C55E]' : 'text-[#F97316]'
                          }`}
                        >
                          {site.ownershipStatus === 'VERIFIED' ? 'Verified' : 'Pending Verification'}
                        </span>
                        {site.lastStatus && lastStyle && (
                          <>
                            <span className="text-[#8A8A8A]">·</span>
                            <span className={`text-[12.5px] font-medium ${lastStyle.text}`}>{site.lastStatus}</span>
                          </>
                        )}
                      </div>
                      <div className="text-[12.5px] text-[#B3B3B3] font-mono">
                        {site.targetInfrastructure} · {site.verificationMethod}
                        {site.lastCheckedAt ? ` · Checked ${new Date(site.lastCheckedAt).toLocaleString()}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleScanNow(site)}
                        className="btn-secondary-tactile h-9 inline-flex items-center gap-1.5 px-3 rounded-xl text-[13px] font-medium disabled:opacity-45 cursor-pointer"
                      >
                        {busyId === `scan-${site.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-[#F97316]" />
                        )}
                        Scan Now
                      </button>

                      {site.ownershipStatus !== 'VERIFIED' && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleVerifyOwnership(site)}
                          className="btn-primary-tactile h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl text-[13px] disabled:opacity-45 cursor-pointer"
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
                        className={`h-9 inline-flex items-center gap-1.5 px-3 rounded-xl text-[13px] font-medium border disabled:opacity-40 cursor-pointer transition-colors ${
                          site.autoRepairEnabled
                            ? 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#22C55E]'
                            : 'bg-[#1A1A1A] border-[#383838] text-[#D4D4D4]'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Auto-Repair: {site.autoRepairEnabled ? 'ON' : 'OFF'}
                      </button>

                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleToggleMonitoring(site)}
                        className={`h-9 inline-flex items-center gap-1.5 px-3 rounded-xl text-[13px] font-medium border disabled:opacity-45 cursor-pointer transition-colors ${
                          site.monitoringEnabled
                            ? 'bg-[#F97316]/15 border-[#F97316]/35 text-[#F5F5F5]'
                            : 'bg-[#1A1A1A] border-[#383838] text-[#D4D4D4]'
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
                        className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[#1A1A1A] hover:bg-[#EF4444]/10 border border-[#383838] text-[#B3B3B3] hover:text-[#EF4444] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Verification Token Instructions */}
                  <div className="surface-inset p-4 text-[13px] space-y-1.5">
                    <div className="font-mono text-[12.5px] text-[#F97316]">
                      Verification Token: <span className="text-[#F5F5F5] select-all">{site.verificationToken}</span>
                    </div>
                    {site.ownershipStatus !== 'VERIFIED' ? (
                      <div className="text-[#B3B3B3] leading-relaxed">
                        {site.verificationMethod === 'DNS_TXT'
                          ? `Add a DNS TXT record containing "sentinel-verify=${site.verificationToken}" on ${site.hostname} or _sentinel.${site.hostname}, then click Verify Ownership.`
                          : site.verificationMethod === 'HTTP_WELL_KNOWN'
                            ? `Host "${site.verificationToken}" at ${site.origin}/.well-known/sentinel-verify.txt, then click Verify Ownership.`
                            : 'Connect a supported cloud/server integration under Integrations or configure a recovery endpoint, then click Verify Ownership.'}
                      </div>
                    ) : (
                      <div className="text-[#22C55E]">
                        Verified {site.verifiedAt ? new Date(site.verifiedAt).toLocaleString() : 'N/A'} — {site.verificationDetails}
                      </div>
                    )}
                    <div className="text-[12px] font-mono text-[#8A8A8A]">
                      Allowed Operations: {site.allowedOperations.join(', ') || 'None'} · Recovery Webhook:{' '}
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
        <section className="surface-card overflow-hidden">
          <div className="px-6 py-4 border-b border-[#383838]">
            <h2 className="text-[16px] font-semibold text-[#F5F5F5]">Website Crash Recovery Executions</h2>
            <p className="text-[13px] text-[#B3B3B3] mt-0.5">
              Execution log of autonomous crash recovery operations and post-repair verification probes.
            </p>
          </div>
          <div className="divide-y divide-[#383838]">
            {crashRecoveryScans.map((scan) => (
              <div key={scan.scanId} className="p-5 flex flex-wrap items-start justify-between gap-4 text-[13.5px]">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2.5 font-mono text-[13px] flex-wrap">
                    <span className="text-[#F97316] font-semibold">{scan.websiteUrl}</span>
                    <span className="text-[#8A8A8A]">{scan.scanId}</span>
                    <span className="text-[#F97316]">{scan.autoRepairExecution.repairStatus}</span>
                  </div>
                  <div className="text-[#F5F5F5]">
                    {scan.autoRepairExecution.executed
                      ? `${scan.autoRepairExecution.authorizedOperation}: ${scan.autoRepairExecution.executionOutput}`
                      : scan.autoRepairExecution.skippedReason}
                  </div>
                  {scan.autoRepairExecution.verificationResult && (
                    <div className="text-[12.5px] text-[#22C55E]">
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
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/35 text-[#EF4444] text-[13px] font-medium shrink-0 cursor-pointer"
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
