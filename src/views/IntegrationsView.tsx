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
    <div className="space-y-6 pb-12">
      <div>
        <h1 className="text-[26px] sm:text-[28px] font-bold text-[#F5F5F5] tracking-tight leading-tight">
          Integrations
        </h1>
        <p className="text-[14.5px] text-[#B3B3B3] mt-1.5">
          Connect repositories, error trackers, and cloud observability sources. Credentials are stored strictly server-side.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {integrations.map((item) => (
          <div key={item.provider} className="surface-card p-6 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold text-[#F5F5F5]">{item.name}</h2>
                  <div className="text-[13px] text-[#B3B3B3] mt-0.5">
                    {item.category} · {item.hasSecretSaved ? 'Server credential stored' : 'Not configured'}
                  </div>
                </div>
                <ConnectionStatusLabel status={item.status} />
              </div>

              <p className="text-[14px] text-[#D4D4D4] leading-relaxed">{item.description}</p>

              {(item.projectOrRepo || item.endpointUrl) && (
                <div className="surface-inset px-4 py-3 text-[12.5px] font-mono text-[#B3B3B3] space-y-1">
                  {item.projectOrRepo && <div className="text-[#F5F5F5]">Target: {item.projectOrRepo}</div>}
                  {item.endpointUrl && <div className="truncate">Endpoint: {item.endpointUrl}</div>}
                  {item.lastTestedAt && <div>Last verified: {new Date(item.lastTestedAt).toLocaleString()}</div>}
                </div>
              )}

              {item.lastError && (
                <div className="text-[13px] text-[#EF4444] bg-[#EF4444]/10 border border-[#EF4444]/30 rounded-xl px-4 py-2.5">
                  {item.lastError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-4 border-t border-[#383838]">
              <button
                type="button"
                onClick={() => openConfigModal(item)}
                className="btn-secondary-tactile h-9.5 inline-flex items-center gap-2 px-4 text-[13px] font-medium rounded-xl whitespace-nowrap cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-[#B3B3B3]" />
                Configure
              </button>

              <button
                type="button"
                onClick={() => handleTestOrConnect(item)}
                disabled={busyProvider === item.provider}
                className="btn-primary-tactile h-9.5 inline-flex items-center gap-2 px-4 text-[13px] rounded-xl whitespace-nowrap disabled:opacity-45 cursor-pointer"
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
                  className="h-9.5 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium bg-[#EF4444]/15 hover:bg-[#EF4444]/25 text-[#EF4444] border border-[#EF4444]/35 rounded-xl whitespace-nowrap cursor-pointer"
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
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="config-int-title"
          onClick={() => setEditing(null)}
        >
          <form
            onSubmit={handleSaveConfig}
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated animate-modal-enter w-full max-w-lg p-6 sm:p-7 space-y-5"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="config-int-title" className="text-[18px] font-semibold text-[#F5F5F5]">
                  Configure {editing.name}
                </h2>
                <p className="text-[13px] text-[#B3B3B3] mt-0.5">{editing.category}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close integration configuration"
                className="p-2 rounded-lg text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929]/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="surface-inset p-4 space-y-2">
              <div className="text-[13px] font-semibold text-[#F97316]">Setup Instructions</div>
              <ol className="list-decimal pl-5 space-y-1.5 text-[13px] text-[#D4D4D4] leading-relaxed">
                {editing.setupInstructions.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="space-y-4">
              {editing.requiredFields.map((field) => {
                if (field.key === 'endpointUrl') {
                  return (
                    <div key={field.key}>
                      <label htmlFor={`field-${field.key}`} className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5">
                        {field.label}
                      </label>
                      <input
                        id={`field-${field.key}`}
                        type="url"
                        required={field.required}
                        value={endpointUrl}
                        onChange={(e) => setEndpointUrl(e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
                      />
                    </div>
                  );
                }
                if (field.key === 'projectOrRepo') {
                  return (
                    <div key={field.key}>
                      <label htmlFor={`field-${field.key}`} className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5">
                        {field.label}
                      </label>
                      <input
                        id={`field-${field.key}`}
                        type="text"
                        required={field.required}
                        value={projectOrRepo}
                        onChange={(e) => setProjectOrRepo(e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#F97316]"
                      />
                    </div>
                  );
                }
                return (
                  <div key={field.key}>
                    <label htmlFor={`field-${field.key}`} className="block text-[13px] font-medium text-[#D4D4D4] mb-1.5">
                      {field.label} (stored server-side only)
                    </label>
                    <input
                      id={`field-${field.key}`}
                      type="password"
                      required={field.required && !editing.hasSecretSaved}
                      value={secretValues[field.key] ?? ''}
                      onChange={(e) => setSecretValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={editing.hasSecretSaved ? '•••••••• (leave blank to keep saved secret)' : field.placeholder}
                      className="w-full h-10 px-3.5 text-[13.5px] bg-[#1A1A1A] border border-[#383838] rounded-xl text-[#F5F5F5] placeholder:text-[#8A8A8A] font-mono focus:outline-none focus:border-[#F97316]"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="btn-secondary-tactile h-10 px-4 text-[13.5px] font-medium rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-primary-tactile h-10 px-5 text-[13.5px] rounded-xl disabled:opacity-45 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Credentials'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
