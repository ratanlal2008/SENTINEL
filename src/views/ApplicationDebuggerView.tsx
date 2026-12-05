import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Globe, Smartphone } from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { DebuggerSessionRecord, RealTimePredictionSnapshot } from '../shared/types';
import { AndroidDebuggerWorkspace } from '../components/debugger/AndroidDebuggerWorkspace';
import { RealTimePredictionsPanel } from '../components/debugger/RealTimePredictionsPanel';
import { WebDebuggerWorkspace } from '../components/debugger/WebDebuggerWorkspace';
import { SeverityLabel } from '../components/StatusText';

type DebuggerModeView = 'HOME' | 'WEB' | 'ANDROID';

export const ApplicationDebuggerView: React.FC = () => {
  const { operatingMode, dataRevision, realTimePredictions, refreshRealTimePredictions, showToast } =
    useSentinel();

  const [viewMode, setViewMode] = useState<DebuggerModeView>('HOME');
  const [selectedSession, setSelectedSession] = useState<DebuggerSessionRecord | null>(null);
  const [sessions, setSessions] = useState<DebuggerSessionRecord[]>([]);
  const [predictions, setPredictions] = useState<RealTimePredictionSnapshot | null>(
    realTimePredictions
  );
  const [loading, setLoading] = useState(true);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await sentinelApi.getDebuggerSessions(operatingMode);
      setSessions(res.sessions);
      setPredictions(res.predictions);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Failed to load Application Debugger sessions.'
      );
    } finally {
      setLoading(false);
    }
  }, [operatingMode, showToast]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions, dataRevision]);

  useEffect(() => {
    if (realTimePredictions) {
      setPredictions(realTimePredictions);
    }
  }, [realTimePredictions]);

  const handleOpenWorkspace = (platform: 'WEB' | 'ANDROID', session: DebuggerSessionRecord | null = null) => {
    setSelectedSession(session);
    setViewMode(platform);
  };

  const handleAnalysisComplete = (
    session: DebuggerSessionRecord,
    nextPredictions: RealTimePredictionSnapshot
  ) => {
    setSessions((prev) => [session, ...prev.filter((s) => s.id !== session.id)]);
    setPredictions(nextPredictions);
    void refreshRealTimePredictions();
  };

  if (viewMode === 'WEB') {
    return (
      <WebDebuggerWorkspace
        initialSession={selectedSession?.platform === 'WEB' ? selectedSession : null}
        onBack={() => {
          setViewMode('HOME');
          setSelectedSession(null);
        }}
        onAnalysisComplete={handleAnalysisComplete}
      />
    );
  }

  if (viewMode === 'ANDROID') {
    return (
      <AndroidDebuggerWorkspace
        initialSession={selectedSession?.platform === 'ANDROID' ? selectedSession : null}
        onBack={() => {
          setViewMode('HOME');
          setSelectedSession(null);
        }}
        onAnalysisComplete={handleAnalysisComplete}
      />
    );
  }

  return (
    <div className="space-y-8 pb-24 animate-page-enter">
      {/* Main Page Heading */}
      <div className="space-y-2 max-w-3xl">
        <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[#F5F5F5]">
          Application Debugger
        </h1>
        <p className="text-[15px] text-[#B3B3B3] leading-relaxed">
          Investigate application errors, understand root causes, and generate intelligent debugging solutions.
        </p>
      </div>

      {/* Primary Two Equal-Weight Selection Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* Card 1: Web Application */}
        <article className="surface-elevated p-7 flex flex-col justify-between gap-7 hover:border-[#F97316]/40 transition-colors">
          <div className="space-y-4">
            <div className="w-12 h-12 rounded-[12px] bg-[#F97316]/12 border border-[#F97316]/25 flex items-center justify-center">
              <Globe className="w-6 h-6 text-[#F97316]" />
            </div>
            <div className="space-y-2">
              <h2 className="text-[20px] font-semibold text-[#F5F5F5] tracking-tight">
                Web Application
              </h2>
              <p className="text-[14.5px] text-[#B3B3B3] leading-relaxed">
                Analyze website errors using application logs, server logs, browser console output, and stack traces.
              </p>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => handleOpenWorkspace('WEB', null)}
              className="btn-primary-tactile w-full sm:w-auto px-5 h-11 rounded-[11px] text-[14px] inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <span>Analyze Web Application</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </article>

        {/* Card 2: Android Application */}
        <article className="surface-elevated p-7 flex flex-col justify-between gap-7 hover:border-[#F97316]/45 transition-colors">
          <div className="space-y-4">
            <div className="w-12 h-12 rounded-[12px] bg-[#F97316]/12 border border-[#F97316]/25 flex items-center justify-center">
              <Smartphone className="w-6 h-6 text-[#F97316]" />
            </div>
            <div className="space-y-2">
              <h2 className="text-[20px] font-semibold text-[#F5F5F5] tracking-tight">
                Android Application
              </h2>
              <p className="text-[14.5px] text-[#B3B3B3] leading-relaxed">
                Investigate Android application crashes using bug reports generated from mobile Developer Options.
              </p>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => handleOpenWorkspace('ANDROID', null)}
              className="btn-primary-tactile w-full sm:w-auto px-5 h-11 rounded-[11px] text-[14px] inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <span>Analyze Android Application</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </article>
      </div>

      {/* Real-Time Cross-Platform Error Predictions */}
      <RealTimePredictionsPanel
        predictions={predictions}
        onRefresh={() => void loadSessions()}
        refreshing={loading}
      />

      {/* Recent Debugging Sessions */}
      <section className="surface-card overflow-hidden">
        <div className="px-6 py-5 border-b border-[#383838] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Recent Debugging Sessions</h2>
            <p className="text-[13.5px] text-[#B3B3B3] mt-0.5">
              Persisted Web and Android analyses connected to SENTINEL incidents and Operational Memory.
            </p>
          </div>
          <span className="text-[13px] font-mono tabular-nums text-[#B3B3B3]">
            {sessions.length} session{sessions.length === 1 ? '' : 's'}
          </span>
        </div>

        {sessions.length === 0 && !loading ? (
          <div className="px-6 py-10 text-center text-[14px] text-[#B3B3B3]">
            No debugging sessions recorded in {operatingMode === 'LIVE' ? 'Live' : 'Demo'} mode yet. Choose Web Application or Android Application above to run your first analysis.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#383838] text-[12.5px] font-medium text-[#B3B3B3]">
                  <th className="py-3.5 px-6 whitespace-nowrap">Platform</th>
                  <th className="py-3.5 px-4">Target & Root Cause</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Severity</th>
                  <th className="py-3.5 px-4 whitespace-nowrap text-right">Errors</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Analyzed</th>
                  <th className="py-3.5 px-6 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#383838] text-[14px]">
                {sessions.map((session) => (
                  <tr
                    key={session.id}
                    className="hover:bg-[#313131]/45 transition-colors"
                  >
                    <td className="py-4 px-6 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2 text-[13.5px] font-medium text-[#F5F5F5]">
                        {session.platform === 'ANDROID' ? (
                          <Smartphone className="w-4 h-4 text-[#F97316]" />
                        ) : (
                          <Globe className="w-4 h-4 text-[#F97316]" />
                        )}
                        <span>{session.platform === 'ANDROID' ? 'Android' : 'Web'}</span>
                      </span>
                    </td>
                    <td className="py-4 px-4 max-w-md">
                      <div className="font-medium text-[#F5F5F5] truncate">
                        {session.targetLabel}
                      </div>
                      <div className="text-[13px] text-[#B3B3B3] truncate mt-0.5">
                        {session.rca.primaryRootCause}
                      </div>
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap">
                      <SeverityLabel severity={session.rca.severity} />
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap text-right font-mono tabular-nums text-[#F5F5F5]">
                      {session.errors.length}
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap text-[13px] font-mono tabular-nums text-[#B3B3B3]">
                      {new Date(session.createdAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-4 px-6 whitespace-nowrap text-right">
                      <button
                        type="button"
                        onClick={() => handleOpenWorkspace(session.platform, session)}
                        className="btn-secondary-tactile px-3.5 h-8 rounded-[8px] text-[12.5px] whitespace-nowrap"
                      >
                        Open Report
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
