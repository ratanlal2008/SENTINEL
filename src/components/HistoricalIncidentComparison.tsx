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
import type {
  IncidentComparisonPayload,
  SimilarityMatchTier,
} from '../shared/types';

interface HistoricalIncidentComparisonProps {
  /** Optional fixed incident ID (e.g. when embedded in HAWKEYE Workspace) */
  incidentId?: string | null;
  /** Compact mode hides the incident dropdown and keeps layout tight inside HAWKEYE */
  compact?: boolean;
}

function tierDisplay(tier: SimilarityMatchTier): {
  label: string;
  tone: string;
} {
  switch (tier) {
    case 'EXACT':
      return { label: 'EXACT MATCH', tone: 'text-emerald-300 border-emerald-500/40 bg-emerald-950/50' };
    case 'PARTIAL':
      return { label: 'PARTIAL SIMILARITY', tone: 'text-sky-300 border-sky-500/40 bg-sky-950/50' };
    case 'WEAK':
      return { label: 'WEAK SIMILARITY', tone: 'text-amber-300 border-amber-500/40 bg-amber-950/50' };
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

  // Recovery verification feedback form state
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
  }, [selectedId, loadComparison, learningDashboard?.metrics.totalHistoricalIncidents, learningDashboard?.enabled]);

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
          : 'Learning Agent is disabled; HAWKEYE relies on current diagnostics only.'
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
          appHealthy: Number.isFinite(parsedPostHttp) && parsedPostHttp < 400 && Number(postErrFreq) === 0,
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
      showToast('error', err instanceof Error ? err.message : 'Failed to submit verification feedback.');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const curr = comparison?.currentIncident ?? null;
  const rec = comparison?.recommendation ?? null;
  const attempts = comparison?.attempts ?? [];

  return (
    <section
      data-testid="historical-incident-comparison"
      className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <GitCompare className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Historical Incident Comparison &amp; Adaptive Recommendation
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Compares the current incident against SQLite Operational Memory, clearly distinguishing exact, partial, and weak matches.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!compact && (
            <select
              aria-label="Select incident to compare against SQLite history"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#090F1D] border border-slate-700 rounded-md text-slate-100 font-mono max-w-[260px]"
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-md transition-colors disabled:opacity-45"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{analyzing ? 'Analyzing...' : 'Analyze with Learning Agent'}</span>
          </button>

          {!compact && selectedId && (
            <button
              type="button"
              data-testid="toggle-feedback-form-btn"
              onClick={() => setShowFeedbackForm((prev) => !prev)}
              disabled={userRole === 'viewer'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-md transition-colors disabled:opacity-45"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>{showFeedbackForm ? 'Close Verification' : 'Verify Recovery Outcome'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Before/After Recovery Verification Form */}
      {showFeedbackForm && selectedId && (
        <form
          onSubmit={handleSubmitFeedback}
          className="px-5 py-4 bg-[#0B1222] border-b border-slate-800 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">
              Record Before vs. After Recovery Verification ({selectedId})
            </h3>
            <span className="text-[11px] text-slate-400">
              Outcome is calculated strictly from real health deltas — never command exit alone
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Recovery Action Performed</span>
              <input
                type="text"
                required
                value={recoveryMethod}
                onChange={(e) => setRecoveryMethod(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Duration (sec)</span>
              <input
                type="number"
                min={0}
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">HTTP Status (Before -&gt; After)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  value={preHttpStatus}
                  onChange={(e) => setPreHttpStatus(e.target.value)}
                  className="w-1/2 px-2 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
                />
                <input
                  type="number"
                  value={postHttpStatus}
                  onChange={(e) => setPostHttpStatus(e.target.value)}
                  className="w-1/2 px-2 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
                />
              </div>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">CPU % (Before -&gt; After)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={preCpu}
                  onChange={(e) => setPreCpu(e.target.value)}
                  className="w-1/2 px-2 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={postCpu}
                  onChange={(e) => setPostCpu(e.target.value)}
                  className="w-1/2 px-2 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
                />
              </div>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Errors/min (Before -&gt; After)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  value={preErrFreq}
                  onChange={(e) => setPreErrFreq(e.target.value)}
                  className="w-1/2 px-2 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
                />
                <input
                  type="number"
                  min={0}
                  value={postErrFreq}
                  onChange={(e) => setPostErrFreq(e.target.value)}
                  className="w-1/2 px-2 py-1.5 bg-[#090F1D] border border-slate-700 rounded text-slate-100 font-mono"
                />
              </div>
            </label>
            <label className="flex items-center gap-2 pt-5">
              <input
                type="checkbox"
                checked={executionSucceeded}
                onChange={(e) => setExecutionSucceeded(e.target.checked)}
                className="rounded border-slate-600 bg-[#090F1D]"
              />
              <span className="text-slate-300">Execution command returned OK</span>
            </label>
            <div className="sm:col-span-2 flex items-end justify-end">
              <button
                type="submit"
                disabled={submittingFeedback}
                className="px-4 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors disabled:opacity-50"
              >
                {submittingFeedback ? 'Verifying & Saving...' : 'Verify & Persist to SQLite'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main Comparison Body */}
      {loading ? (
        <div className="p-6 text-xs text-slate-400">Loading SQLite operational comparison...</div>
      ) : !curr ? (
        <div className="p-6 text-xs text-slate-400">
          {selectedId
            ? `Incident ${selectedId} is not yet synced into SQLite Operational Memory. Run Root Cause Analysis or click "Analyze with Learning Agent" to compare against historical records.`
            : 'No incidents available in SQLite Operational Memory yet. Ingest logs or investigate a website incident to begin building operational memory.'}
        </div>
      ) : (
        <div className="p-5 grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* LEFT: CURRENT INCIDENT & RECOMMENDATION */}
          <div className="xl:col-span-5 bg-[#090F1D] border border-slate-800 rounded-md p-4 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
              <span className="text-xs font-semibold text-slate-100">Current Incident</span>
              <span className="font-mono text-xs text-sky-300">{curr.incidentId}</span>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-xs">
              <div>
                <dt className="text-[11px] text-slate-500">Error Type</dt>
                <dd className="text-slate-100 font-medium mt-0.5">{curr.incidentType}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-500">Service / Target</dt>
                <dd className="text-slate-200 font-mono text-[11px] mt-0.5 truncate" title={curr.serviceIdentifier}>
                  {curr.serviceIdentifier}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-500">CPU Usage</dt>
                <dd className="text-slate-200 font-mono tabular-nums mt-0.5">
                  {curr.cpuUsage !== null ? `${curr.cpuUsage}%` : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-500">Memory Usage</dt>
                <dd className="text-slate-200 font-mono tabular-nums mt-0.5">
                  {curr.memoryUsage !== null ? `${curr.memoryUsage}%` : 'Not reported'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[11px] text-slate-500">Identified Root Cause</dt>
                <dd className="text-slate-200 mt-0.5 leading-relaxed">
                  {curr.identifiedRootCause || 'Pending HAWKEYE Root Cause Analysis'}
                </dd>
              </div>
            </dl>

            {/* Current Recommendation Box */}
            {rec && (
              <div className="pt-3 border-t border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                    <BrainCircuit className="w-3.5 h-3.5" />
                    <span>Adaptive Recommendation</span>
                  </div>
                  {rec.historicalSuccessRatePct !== null && (
                    <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                      {rec.historicalSuccessRatePct}% (n={rec.sampleSize})
                    </span>
                  )}
                </div>

                {!rec.learningEnabled ? (
                  <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded p-2.5">
                    {rec.disabledNotice}
                  </div>
                ) : (
                  <>
                    <div className="text-xs font-semibold text-slate-100">
                      {rec.recommendedRecovery
                        ? rec.recommendedRecovery
                        : 'No automatic historical recovery recommended — use HAWKEYE current diagnostics'}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{rec.rationale}</p>

                    {rec.uncertaintyNotice && (
                      <div className="flex items-start gap-2 text-[11px] text-amber-200 bg-amber-950/30 border border-amber-500/30 rounded p-2.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{rec.uncertaintyNotice}</span>
                      </div>
                    )}

                    {rec.requiresHumanInvestigation && rec.humanInvestigationReason && (
                      <div className="flex items-start gap-2 text-[11px] text-red-200 bg-red-950/30 border border-red-500/35 rounded p-2.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                        <span>
                          <strong>Human Investigation Recommended:</strong> {rec.humanInvestigationReason}
                        </span>
                      </div>
                    )}

                    {rec.previouslyFailedMethods.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-semibold text-red-300">
                          Previously Failed Recovery Caution
                        </div>
                        {rec.previouslyFailedMethods.map((fm) => (
                          <div
                            key={fm.recoveryMethod}
                            className="text-[11px] text-red-200/90 bg-red-950/25 border border-red-500/25 rounded p-2"
                          >
                            <div className="font-semibold">
                              {fm.recoveryMethod} ({fm.failedCount}/{fm.totalAttempts} failed)
                            </div>
                            <div className="text-slate-400 mt-0.5">{fm.cautionNote}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {rec.alternativeStrategies.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <div className="text-[11px] font-semibold text-slate-300">
                          Alternative Strategies
                        </div>
                        <ul className="list-disc list-inside text-[11px] text-slate-400 space-y-0.5">
                          {rec.alternativeStrategies.map((alt) => (
                            <li key={alt}>{alt}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="text-[10px] text-slate-500 pt-2 border-t border-slate-800/70">
                      {rec.retrievalNote}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Recorded Verification Attempts for Current Incident */}
            {attempts.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-300">
                  Recorded Recovery Attempts ({attempts.length})
                </div>
                {attempts.map((a) => (
                  <div
                    key={a.id}
                    className="text-[11px] bg-[#0F172A] border border-slate-800 rounded p-2 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-slate-200 font-medium truncate">
                        #{a.attemptNumber} · {a.recoveryMethod}
                      </div>
                      <div className="text-slate-400">{a.verificationSummary}</div>
                    </div>
                    <span
                      className={`font-mono font-semibold shrink-0 ${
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

          {/* RIGHT: SIMILAR HISTORICAL INCIDENTS */}
          <div className="xl:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <History className="w-4 h-4 text-sky-400" />
                <span>
                  Similar Historical Incidents ({rec?.similarIncidents.length ?? 0})
                </span>
              </div>
              {rec && rec.similarIncidentsCount > 0 && (
                <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                  <span className="text-emerald-400">{rec.exactMatchesCount} Exact</span>
                  <span className="text-sky-400">{rec.partialMatchesCount} Partial</span>
                  <span className="text-amber-300">{rec.weakMatchesCount} Weak</span>
                </div>
              )}
            </div>

            {!rec || !rec.learningEnabled ? (
              <div className="bg-[#090F1D] border border-slate-800 rounded-md p-6 text-xs text-slate-400">
                Historical similarity comparison is paused while the Learning Agent is disabled.
              </div>
            ) : rec.similarIncidents.length === 0 ? (
              <div className="bg-[#090F1D] border border-slate-800 rounded-md p-6 text-xs text-slate-400 space-y-1.5">
                <div className="font-semibold text-slate-200">
                  No Similar Historical Incidents Found
                </div>
                <p>
                  This incident does not match any prior operational records above the similarity threshold. HAWKEYE will rely on current diagnostic evidence and store the verified outcome to expand Operational Memory.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {rec.similarIncidents.map((m) => {
                  const tier = tierDisplay(m.matchTier);
                  return (
                    <div
                      key={m.incidentId}
                      className="bg-[#090F1D] border border-slate-800 rounded-md p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-sky-300">
                            {m.incidentId}
                          </span>
                          <span
                            className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded border ${tier.tone}`}
                          >
                            {tier.label} · {m.similarityScore}%
                          </span>
                          <span className="text-[11px] text-slate-500 font-mono">
                            {new Date(m.incidentTimestamp).toLocaleDateString()}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs font-mono">
                          {m.recoveryOutcome === 'SUCCESSFUL' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          ) : m.recoveryOutcome === 'FAILED' ? (
                            <XCircle className="w-3.5 h-3.5 text-red-400" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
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
                            {m.recoveryOutcome}
                          </span>
                          {m.recoveryDurationSec !== null && (
                            <span className="text-slate-400 tabular-nums">
                              · {m.recoveryDurationSec}s
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-[11px] text-slate-500">Error Type: </span>
                          <span className="text-slate-200 font-medium">{m.incidentType}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-500">Recovery Method: </span>
                          <span className="text-slate-200">
                            {m.recoveryActionPerformed || 'Not recorded'}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-[11px] text-slate-500">Historical Root Cause: </span>
                          <span className="text-slate-300">
                            {m.identifiedRootCause || 'Not recorded'}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-400 leading-relaxed pt-2 border-t border-slate-800/80">
                        {m.similarityExplanation}
                      </p>

                      {m.infrastructureDriftWarnings.length > 0 && (
                        <div className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded px-2.5 py-1.5">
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
