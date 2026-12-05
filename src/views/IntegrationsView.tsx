import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plug, Settings2, Unplug, X } from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { IntegrationConfig } from '../shared/types';
import { ConnectionStatusLabel } from '../components/StatusText';

export const IntegrationsView: React.FC = () => {
  const { dataRevision, bumpRevision, showToast } = useSentinel();
  const [integrations, setIntegrations] = useState<IntegrationConfig[]>([]);
  const [editing, setEditing] = useState<IntegrationConfig | null>(null);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [projectOrRepo, setProjectOrRepo] = useState('');
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadIntegrations = async () => {
    try {
      const res = await sentinelApi.getIntegrations();
      setIntegrations(res.items);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load integrations');
    }
  };

  useEffect(() => {
    loadIntegrations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataRevision]);

  const openConfigModal = (item: IntegrationConfig) => {
    setEditing(item);
    setEndpointUrl(item.endpointUrl);
    setProjectOrRepo(item.projectOrRepo);
    setSecretValues({});
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await sentinelApi.configureIntegration(editing.provider, {
        endpointUrl,
        projectOrRepo,
        secrets: secretValues,
      });
      setEditing(null);
      bumpRevision();
      showToast('success', `Saved ${editing.name} credentials securely on the server. Click Test Connection to verify.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save configuration');
    } finally {
      setSaving(false);
    }
  };

  const handleTestOrConnect = async (item: IntegrationConfig) => {
    setBusyProvider(item.provider);
    try {
      const res = await sentinelApi.testIntegration(item.provider);
      bumpRevision();
      if (res.ok) {
        showToast('success', res.message);
      } else {
        showToast('error', res.message);
        if (res.status === 'CONFIGURATION_REQUIRED') {
          openConfigModal(res.integration);
        }
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Connection test failed');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDisconnect = async (item: IntegrationConfig) => {
    setBusyProvider(item.provider);
    try {
      await sentinelApi.disconnectIntegration(item.provider, false);
      bumpRevision();
      showToast('info', `${item.name} disconnected.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Disconnect failed');
    } finally {
      setBusyProvider(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80">
        <h1 className="text-2xl font-bold text-slate-100 tracking-tight">Integrations</h1>
        <p className="text-sm text-slate-400 mt-1">
          Connect repositories, error trackers, and cloud observability sources. Secrets are stored strictly server-side; CONNECTED is shown only after a real verified connection test.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-2 gap-4">
        {integrations.map((item) => (
          <div
            key={item.provider}
            className="bg-[#0F172A] border border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">{item.name}</h2>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {item.category} · {item.hasSecretSaved ? 'Server secret stored' : 'No secret stored'}
                  </div>
                </div>
                <ConnectionStatusLabel status={item.status} />
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{item.description}</p>

              {(item.projectOrRepo || item.endpointUrl) && (
                <div className="text-xs font-mono text-slate-400 bg-[#090F1D] border border-slate-800/80 rounded px-3 py-2 space-y-0.5">
                  {item.projectOrRepo && <div>Target: {item.projectOrRepo}</div>}
                  {item.endpointUrl && <div className="truncate">Endpoint: {item.endpointUrl}</div>}
                  {item.lastTestedAt && <div>Last Tested: {new Date(item.lastTestedAt).toLocaleString()}</div>}
                </div>
              )}

              {item.lastError && (
                <div className="text-xs text-red-300 bg-red-950/30 border border-red-500/30 rounded px-3 py-2">
                  {item.lastError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => openConfigModal(item)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-md whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Configure
              </button>

              <button
                type="button"
                onClick={() => handleTestOrConnect(item)}
                disabled={busyProvider === item.provider}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md whitespace-nowrap disabled:opacity-50"
              >
                {item.status === 'CONNECTED' ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {busyProvider === item.provider ? 'Testing...' : 'Test Connection'}
                  </>
                ) : (
                  <>
                    <Plug className="w-3.5 h-3.5" />
                    {busyProvider === item.provider ? 'Testing...' : 'Test & Connect'}
                  </>
                )}
              </button>

              {item.status === 'CONNECTED' && (
                <button
                  type="button"
                  onClick={() => handleDisconnect(item)}
                  disabled={busyProvider === item.provider}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-900/40 hover:bg-red-800/50 text-red-300 border border-red-500/30 rounded-md whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  Disconnect
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Integration Configuration Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75" role="dialog" aria-modal="true" aria-labelledby="config-int-title">
          <form
            onSubmit={handleSaveConfig}
            className="w-full max-w-lg bg-[#0F172A] border border-slate-700 rounded-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="config-int-title" className="text-base font-semibold text-slate-100">
                Configure {editing.name}
              </h2>
              <button type="button" onClick={() => setEditing(null)} aria-label="Close integration configuration" className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-[#090F1D] border border-slate-800 rounded p-3.5 space-y-1.5">
              <div className="text-xs font-semibold text-sky-300">Setup Instructions</div>
              <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-400">
                {editing.setupInstructions.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="space-y-3">
              {editing.requiredFields.map((field) => {
                if (field.key === 'endpointUrl') {
                  return (
                    <div key={field.key}>
                      <label htmlFor={`field-${field.key}`} className="block text-xs font-medium text-slate-300 mb-1">
                        {field.label}
                      </label>
                      <input
                        id={`field-${field.key}`}
                        type="url"
                        required={field.required}
                        value={endpointUrl}
                        onChange={(e) => setEndpointUrl(e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
                      />
                    </div>
                  );
                }
                if (field.key === 'projectOrRepo') {
                  return (
                    <div key={field.key}>
                      <label htmlFor={`field-${field.key}`} className="block text-xs font-medium text-slate-300 mb-1">
                        {field.label}
                      </label>
                      <input
                        id={`field-${field.key}`}
                        type="text"
                        required={field.required}
                        value={projectOrRepo}
                        onChange={(e) => setProjectOrRepo(e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100"
                      />
                    </div>
                  );
                }
                return (
                  <div key={field.key}>
                    <label htmlFor={`field-${field.key}`} className="block text-xs font-medium text-slate-300 mb-1">
                      {field.label} (saved server-side only)
                    </label>
                    <input
                      id={`field-${field.key}`}
                      type="password"
                      required={field.required && !editing.hasSecretSaved}
                      value={secretValues[field.key] ?? ''}
                      onChange={(e) => setSecretValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={editing.hasSecretSaved ? '•••••••• (leave blank to keep saved secret)' : field.placeholder}
                      className="w-full px-3 py-2 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 font-mono"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md disabled:opacity-50">
                {saving ? 'Saving Securely...' : 'Save Credentials Securely'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
