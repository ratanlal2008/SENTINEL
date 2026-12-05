import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  GitCompare,
  History,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useSentinel } from '../context/SentinelContext';
import { sentinelApi } from '../lib/api';
import type { IncidentComparisonPayload, SimilarityMatchTier } from '../shared/types';

interface HistoricalIncidentComparisonProps {
  incidentId?: string | null;
  compact?: boolean;
}

function tierDisplay(tier: SimilarityMatchTier): {
  label: string;
  tone: string;
} {
  switch (tier) {
    case 'EXACT':
      return { label: 'Exact match', tone: 'text-emerald-400' };
    case 'PARTIAL':
      return { label: 'Partial match', tone: 'text-[#16B9F4]' };
    case 'WEAK':
      return { label: 'Weak match', tone: 'text-amber-300' };
  }
}

export const HistoricalIncidentComparison: React.FC<HistoricalIncidentComparisonProps> = ({
  incidentId: fixedIncidentId,
  compact = false,
}) => {
  const {
    operatingMode,
    learningDashboard,
    refreshLearningDashboard,
    userRole,
    showToast,
  } = useSentinel();

  const memoryRecords = learningDashboard?.recentMemory ?? [];
  const [selectedId, setSelectedId] = useState<string>(fixedIncidentId ?? '');
  const [comparison, setComparison] = useState<IncidentComparisonPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [showFeedbackForm, setShowFeedbackForm] = useState(false);
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const [recoveryMethod, setRecoveryMethod] = useState('Restart Authorized Service');
  const [executionSucceeded, setExecutionSucceeded] = useState(true);
  const [durationSec, setDurationSec] = useState('28');
  const [preHttpStatus, setPreHttpStatus] = useState('503');
  const [postHttpStatus, setPostHttpStatus] = useState('200');
  const [preCpu, setPreCpu] = useState('92');
  const [postCpu, setPostCpu] = useState('34');
  const [preErrFreq, setPreErrFreq] = useState('18');
  const [postErrFreq, setPostErrFreq] = useState('0');

  useEffect(() => {
    if (fixedIncidentId) {
      setSelectedId(fixedIncidentId);
    } else if (!selectedId && memoryRecords.length > 0) {
      setSelectedId(memoryRecords[0].incidentId);
    }
  }, [fixedIncidentId, memoryRecords, selectedId]);

  const loadComparison = useCallback(
    async (id: string) => {
      if (!id) {
        setComparison(null);
        return;
      }
      setLoading(true);
      try {
        const res = await sentinelApi.compareIncidentHistory(id, operatingMode);
        setComparison(res.comparison);
      } catch {
        setComparison(null);
      } finally {
        setLoading(false);
      }
    },
    [operatingMode]
  );

  useEffect(() => {
    if (selectedId) {
      void loadComparison(selectedId);
    }
  }, [
    selectedId,
    loadComparison,
    learningDashboard?.metrics.totalHistoricalIncidents,
    learningDashboard?.enabled,
  ]);

  const handleAnalyzeNow = async () => {
    if (!selectedId) return;
    if (userRole === 'viewer') {
      showToast('error', 'Viewer role cannot trigger Learning Agent analysis.');
      return;
    }
    setAnalyzing(true);
    try {
      const res = await sentinelApi.analyzeIncidentWithLearning(selectedId, operatingMode, false);
      setComparison(res.comparison);
      await refreshLearningDashboard();
      showToast(
        'success',
        res.recommendation.learningEnabled
          ? `Learning Agent analyzed ${selectedId}: ${res.recommendation.similarIncidentsCount} similar historical incident(s) evaluated.`
          : 'Learning Agent is disabled; HAWKEYE relies on live diagnostics.'
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Adaptive analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    if (userRole === 'viewer') {
      showToast('error', 'Viewer role cannot submit verification feedback.');
      return;
    }
    setSubmittingFeedback(true);
    try {
      const parsedPreHttp = Number(preHttpStatus);
      const parsedPostHttp = Number(postHttpStatus);
      const res = await sentinelApi.submitLearningFeedback({
        incidentId: selectedId,
        mode: operatingMode,
        recoveryMethod: recoveryMethod.trim(),
        recommendedBy: comparison?.recommendation?.recommendedRecovery
          ? 'LEARNING_AGENT+HAWKEYE'
          : 'HAWKEYE_AGENT',
        executedBy: 'HAWKEYE_AGENT',
        executionSucceeded,
        durationSec: Number(durationSec) >= 0 ? Number(durationSec) : null,
        preHealth: {
          websiteAvailable: Number.isFinite(parsedPreHttp) ? parsedPreHttp < 500 : false,
          httpStatus: Number.isFinite(parsedPreHttp) ? parsedPreHttp : null,
          appHealthy: false,
          cpuUtilizationPct: Number.isFinite(Number(preCpu)) ? Number(preCpu) : null,
          errorFrequencyPerMin: Number.isFinite(Number(preErrFreq)) ? Number(preErrFreq) : null,
          serviceAvailable: false,
        },
        postHealth: {
          websiteAvailable: Number.isFinite(parsedPostHttp) ? parsedPostHttp < 500 : null,
          httpStatus: Number.isFinite(parsedPostHttp) ? parsedPostHttp : null,
          appHealthy:
            Number.isFinite(parsedPostHttp) && parsedPostHttp < 400 && Number(postErrFreq) === 0,
          cpuUtilizationPct: Number.isFinite(Number(postCpu)) ? Number(postCpu) : null,
          errorFrequencyPerMin: Number.isFinite(Number(postErrFreq)) ? Number(postErrFreq) : null,
          serviceAvailable: Number.isFinite(parsedPostHttp) ? parsedPostHttp < 500 : null,
        },
      });
      await refreshLearningDashboard();
      await loadComparison(selectedId);
      setShowFeedbackForm(false);
      showToast(
        res.verification.outcome === 'SUCCESSFUL' ? 'success' : 'info',
        `Verification recorded as ${res.verification.outcome}: ${res.verification.summary}`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to submit verification.');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const curr = comparison?.currentIncident ?? null;
  const rec = comparison?.recommendation ?? null;
  const attempts = comparison?.attempts ?? [];

  return (
    <section data-testid="historical-incident-comparison" className="surface-card overflow-hidden">
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-slate-800/75 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <GitCompare className="w-[18px] h-[18px] text-[#8B7CFF]" />
            <h2 className="text-[17px] font-semibold text-[#F1F5FA]">
              Historical Comparison &amp; Adaptive Recommendation
            </h2>
          </div>
          <p className="text-[13.5px] text-[#94A3B8]">
            Compares the selected incident against verified SQLite history to surface reliable recovery evidence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!compact && (
            <select
              aria-label="Select incident to compare against SQLite history"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="px-3 h-10 text-[13px] bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono max-w-[260px]"
            >
              {memoryRecords.length === 0 ? (
                <option value="">No SQLite incidents yet</option>
              ) : (
                memoryRecords.map((m) => (
                  <option key={m.incidentId} value={m.incidentId}>
                    {m.incidentId} · {m.incidentType}
                  </option>
                ))
              )}
            </select>
          )}

          <button
            type="button"
            data-testid="run-learning-analysis-btn"
            onClick={handleAnalyzeNow}
            disabled={!selectedId || analyzing || userRole === 'viewer'}
            className="btn-primary-tactile inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] whitespace-nowrap disabled:opacity-45"
          >
            <Sparkles className="w-4 h-4" />
            <span>{analyzing ? 'Analyzing...' : 'Analyze with Learning Agent'}</span>
          </button>

          {!compact && selectedId && (
            <button
              type="button"
              data-testid="toggle-feedback-form-btn"
              onClick={() => setShowFeedbackForm((prev) => !prev)}
              disabled={userRole === 'viewer'}
              className="btn-secondary-tactile inline-flex items-center gap-2 px-4 h-10 rounded-[10px] text-[13.5px] font-medium whitespace-nowrap disabled:opacity-45"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>{showFeedbackForm ? 'Close Verification' : 'Verify Recovery Outcome'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Recovery Verification Form */}
      {showFeedbackForm && selectedId && (
        <form
          onSubmit={handleSubmitFeedback}
          className="p-5 sm:p-6 bg-[#0D1524] border-b border-slate-800/80 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-[#F1F5FA]">
              Record Before vs. After Recovery Verification ({selectedId})
            </h3>
            <span className="text-[12.5px] text-[#94A3B8]">
              Calculated from measured before/after health deltas
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-[13px]">
            <label className="space-y-1.5">
              <span className="text-[#94A3B8]">Recovery Action Performed</span>
              <input
                type="text"
                required
                value={recoveryMethod}
                onChange={(e) => setRecoveryMethod(e.target.value)}
                className="w-full px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA]"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[#94A3B8]">Duration (sec)</span>
              <input
                type="number"
                min={0}
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                className="w-full px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[#94A3B8]">HTTP Status (Before → After)</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={preHttpStatus}
                  onChange={(e) => setPreHttpStatus(e.target.value)}
                  className="w-1/2 px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
                />
                <input
                  type="number"
                  value={postHttpStatus}
                  onChange={(e) => setPostHttpStatus(e.target.value)}
                  className="w-1/2 px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
                />
              </div>
            </label>
            <label className="space-y-1.5">
              <span className="text-[#94A3B8]">CPU % (Before → After)</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={preCpu}
                  onChange={(e) => setPreCpu(e.target.value)}
                  className="w-1/2 px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={postCpu}
                  onChange={(e) => setPostCpu(e.target.value)}
                  className="w-1/2 px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
                />
              </div>
            </label>
            <label className="space-y-1.5">
              <span className="text-[#94A3B8]">Errors/min (Before → After)</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={preErrFreq}
                  onChange={(e) => setPreErrFreq(e.target.value)}
                  className="w-1/2 px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
                />
                <input
                  type="number"
                  min={0}
                  value={postErrFreq}
                  onChange={(e) => setPostErrFreq(e.target.value)}
                  className="w-1/2 px-3 h-10 bg-[#0B1220] border border-slate-700/80 rounded-[10px] text-[#F1F5FA] font-mono"
                />
              </div>
            </label>
            <label className="flex items-center gap-2.5 pt-6 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={executionSucceeded}
                onChange={(e) => setExecutionSucceeded(e.target.checked)}
                className="w-4 h-4 rounded border-slate-600 bg-[#0B1220]"
              />
              <span>Execution command succeeded</span>
            </label>
            <div className="sm:col-span-2 flex items-end justify-end">
              <button
                type="submit"
                disabled={submittingFeedback}
                className="btn-primary-tactile px-5 h-10 rounded-[10px] text-[13.5px] disabled:opacity-45"
              >
                {submittingFeedback ? 'Verifying & Saving...' : 'Verify & Save to SQLite'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Body */}
      {loading ? (
        <div className="p-6 text-[14px] text-[#94A3B8]">Loading historical comparison...</div>
      ) : !curr ? (
        <div className="p-6 text-[14px] text-[#94A3B8]">
          {selectedId
            ? `Incident ${selectedId} is not yet in SQLite Operational Memory. Run Root Cause Analysis or click "Analyze with Learning Agent".`
            : 'No historical incidents available yet.'}
        </div>
      ) : (
        <div className="p-5 sm:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left Column: Current Incident & Recommendation */}
          <div className="xl:col-span-5 surface-inset p-5 space-y-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <span className="text-[15px] font-semibold text-[#F1F5FA]">Current Incident</span>
              <span className="font-mono text-[13px] text-[#16B9F4]">{curr.incidentId}</span>
            </div>

            <dl className="grid grid-cols-2 gap-4 text-[13.5px]">
              <div>
                <dt className="text-[12px] text-[#64748B]">Error Type</dt>
                <dd className="text-[#F1F5FA] font-medium mt-1">{curr.incidentType}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-[#64748B]">Service</dt>
                <dd className="text-slate-200 font-mono text-[12.5px] mt-1 truncate" title={curr.serviceIdentifier}>
                  {curr.serviceIdentifier}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-[#64748B]">CPU Usage</dt>
                <dd className="text-slate-200 font-mono tabular-nums mt-1">
                  {curr.cpuUsage !== null ? `${curr.cpuUsage}%` : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-[#64748B]">Memory Usage</dt>
                <dd className="text-slate-200 font-mono tabular-nums mt-1">
                  {curr.memoryUsage !== null ? `${curr.memoryUsage}%` : 'Not reported'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[12px] text-[#64748B]">Root Cause</dt>
                <dd className="text-slate-200 mt-1 leading-relaxed">
                  {curr.identifiedRootCause || 'Pending HAWKEYE Root Cause Analysis'}
                </dd>
              </div>
            </dl>

            {/* Adaptive Recommendation */}
            {rec && (
              <div className="pt-4 border-t border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-[#16B9F4]">
                    <BrainCircuit className="w-4 h-4 text-[#8B7CFF]" />
                    <span>Adaptive Recommendation</span>
                  </div>
                  {rec.historicalSuccessRatePct !== null && (
                    <span className="font-mono text-[12.5px] text-emerald-400 tabular-nums">
                      {rec.historicalSuccessRatePct}% (n={rec.sampleSize})
                    </span>
                  )}
                </div>

                {!rec.learningEnabled ? (
                  <div className="text-[13px] text-amber-300 bg-amber-950/25 border border-amber-500/30 rounded-[10px] p-3.5">
                    {rec.disabledNotice}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="text-[14px] font-semibold text-[#F1F5FA]">
                      {rec.recommendedRecovery
                        ? rec.recommendedRecovery
                        : 'No automatic historical recovery recommended — rely on live diagnostics'}
                    </div>
                    <p className="text-[13.5px] text-[#94A3B8] leading-relaxed">{rec.rationale}</p>

                    {rec.uncertaintyNotice && (
                      <div className="flex items-start gap-2.5 text-[13px] text-amber-200 bg-amber-950/25 border border-amber-500/30 rounded-[10px] p-3">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <span>{rec.uncertaintyNotice}</span>
                      </div>
                    )}

                    {rec.requiresHumanInvestigation && rec.humanInvestigationReason && (
                      <div className="flex items-start gap-2.5 text-[13px] text-red-200 bg-red-950/25 border border-red-500/35 rounded-[10px] p-3">
                        <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <span>
                          <strong>Human review recommended:</strong> {rec.humanInvestigationReason}
                        </span>
                      </div>
                    )}

                    {rec.previouslyFailedMethods.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <div className="text-[12.5px] font-semibold text-red-300">
                          Previously Failed Approaches
                        </div>
                        {rec.previouslyFailedMethods.map((fm) => (
                          <div
                            key={fm.recoveryMethod}
                            className="text-[13px] text-red-200/90 bg-red-950/20 border border-red-500/25 rounded-[10px] p-3"
                          >
                            <div className="font-medium">
                              {fm.recoveryMethod} ({fm.failedCount}/{fm.totalAttempts} failed)
                            </div>
                            <div className="text-[#94A3B8] text-[12.5px] mt-0.5">{fm.cautionNote}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {rec.alternativeStrategies.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[12.5px] font-semibold text-slate-300">
                          Alternative Strategies
                        </div>
                        <ul className="list-disc pl-5 text-[13px] text-[#94A3B8] space-y-1">
                          {rec.alternativeStrategies.map((alt) => (
                            <li key={alt}>{alt}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {attempts.length > 0 && (
              <div className="pt-4 border-t border-slate-800/80 space-y-2">
                <div className="text-[13px] font-semibold text-slate-300">
                  Recorded Recovery Attempts ({attempts.length})
                </div>
                {attempts.map((a) => (
                  <div
                    key={a.id}
                    className="p-3 rounded-[10px] bg-[#121D30] border border-slate-800 flex items-start justify-between gap-2 text-[13px]"
                  >
                    <div className="min-w-0">
                      <div className="text-[#F1F5FA] font-medium truncate">
                        #{a.attemptNumber} · {a.recoveryMethod}
                      </div>
                      <div className="text-[#94A3B8] text-[12.5px] mt-0.5">{a.verificationSummary}</div>
                    </div>
                    <span
                      className={`font-medium shrink-0 ${
                        a.verificationOutcome === 'SUCCESSFUL'
                          ? 'text-emerald-400'
                          : a.verificationOutcome === 'FAILED'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {a.verificationOutcome}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Similar Historical Incidents */}
          <div className="xl:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[#F1F5FA]">
                <History className="w-4 h-4 text-[#16B9F4]" />
                <span>Similar Historical Incidents ({rec?.similarIncidents.length ?? 0})</span>
              </div>
              {rec && rec.similarIncidentsCount > 0 && (
                <div className="flex items-center gap-3 text-[12.5px] font-mono text-[#94A3B8]">
                  <span className="text-emerald-400">{rec.exactMatchesCount} exact</span>
                  <span className="text-[#16B9F4]">{rec.partialMatchesCount} partial</span>
                  <span className="text-amber-300">{rec.weakMatchesCount} weak</span>
                </div>
              )}
            </div>

            {!rec || !rec.learningEnabled ? (
              <div className="surface-inset p-6 text-[14px] text-[#94A3B8]">
                Historical similarity comparison is paused while the Learning Agent is disabled.
              </div>
            ) : rec.similarIncidents.length === 0 ? (
              <div className="surface-inset p-6 text-[14px] text-[#94A3B8] space-y-1.5">
                <div className="font-semibold text-[#F1F5FA]">No similar historical incidents found</div>
                <p>
                  This incident does not match prior records above the similarity threshold. HAWKEYE will rely on live diagnostics and store verified outcomes here.
                </p>
              </div>
            ) : (
              <div className="space-y-3.5 max-h-[540px] overflow-y-auto pr-1">
                {rec.similarIncidents.map((m) => {
                  const tier = tierDisplay(m.matchTier);
                  return (
                    <div key={m.incidentId} className="surface-inset p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
                          <span className="font-mono font-semibold text-[#16B9F4]">
                            {m.incidentId}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className={`font-medium ${tier.tone}`}>
                            {tier.label} ({m.similarityScore}%)
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-[#64748B] font-mono text-[12px]">
                            {new Date(m.incidentTimestamp).toLocaleDateString()}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-[13px] font-medium">
                          {m.recoveryOutcome === 'SUCCESSFUL' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          ) : m.recoveryOutcome === 'FAILED' ? (
                            <XCircle className="w-4 h-4 text-red-400" />
                          ) : (
                            <Clock className="w-4 h-4 text-slate-400" />
                          )}
                          <span
                            className={
                              m.recoveryOutcome === 'SUCCESSFUL'
                                ? 'text-emerald-400'
                                : m.recoveryOutcome === 'FAILED'
                                  ? 'text-red-400'
                                  : 'text-amber-300'
                            }
                          >
                            {m.recoveryOutcome
                              .replace(/_/g, ' ')
                              .toLowerCase()
                              .replace(/\b\w/g, (c) => c.toUpperCase())}
                          </span>
                          {m.recoveryDurationSec !== null && (
                            <span className="text-[#64748B] font-mono text-[12px] tabular-nums">
                              · {m.recoveryDurationSec}s
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[13.5px]">
                        <div>
                          <span className="text-[#64748B]">Error type: </span>
                          <span className="text-[#F1F5FA] font-medium">{m.incidentType}</span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Recovery: </span>
                          <span className="text-slate-200">
                            {m.recoveryActionPerformed || 'Not recorded'}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-[#64748B]">Root cause: </span>
                          <span className="text-[#CBD5E1]">
                            {m.identifiedRootCause || 'Not recorded'}
                          </span>
                        </div>
                      </div>

                      <p className="text-[13px] text-[#94A3B8] leading-relaxed pt-2.5 border-t border-slate-800/75">
                        {m.similarityExplanation}
                      </p>

                      {m.infrastructureDriftWarnings.length > 0 && (
                        <div className="text-[12.5px] text-amber-300 bg-amber-950/25 border border-amber-500/30 rounded-[8px] px-3 py-2">
                          {m.infrastructureDriftWarnings.join(' ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
