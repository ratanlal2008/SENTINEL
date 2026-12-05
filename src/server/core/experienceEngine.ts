import type {
  AdaptiveRecommendation,
  FailedMethodWarning,
  HealthIndicatorsSnapshot,
  IncidentMemoryRecord,
  LearningInsightRecord,
  RecoveryAttemptRecord,
  RecoveryEffectivenessRecord,
  RecoveryVerificationOutcome,
  SimilarIncidentMatch,
  SimilarityMatchTier,
} from '../../shared/types';

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'was',
  'were',
  'are',
  'have',
  'has',
  'had',
  'not',
  'into',
  'onto',
  'error',
  'warning',
  'info',
  'failed',
  'failure',
  'incident',
  'service',
  'detected',
  'system',
  'after',
  'before',
  'under',
  'over',
]);

export function tokenizeText(input: string | null | undefined): Set<string> {
  if (!input) return new Set();
  const normalized = input
    .toLowerCase()
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !STOP_WORDS.has(tok) && !/^\d+$/.test(tok));
  return new Set(normalized);
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function numericProximityScore(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const diff = Math.abs(a - b);
  return Math.max(0, 1 - diff / 50);
}

function classifySimilarityTier(score: number): SimilarityMatchTier {
  if (score >= 76) return 'EXACT';
  if (score >= 46) return 'PARTIAL';
  return 'WEAK';
}

export function computeIncidentSimilarity(
  current: IncidentMemoryRecord,
  candidate: IncidentMemoryRecord
): SimilarIncidentMatch | null {
  if (current.incidentId === candidate.incidentId) return null;

  let weightedSum = 0;
  let totalWeight = 0;
  const matchedSignals: string[] = [];
  const driftWarnings: string[] = [];

  // 1. Incident type (weight 24)
  totalWeight += 24;
  const currType = current.incidentType.trim().toLowerCase();
  const candType = candidate.incidentType.trim().toLowerCase();
  if (currType === candType) {
    weightedSum += 24;
    matchedSignals.push(`Identical incident type (${candidate.incidentType})`);
  } else {
    const typeSim = jaccardSimilarity(tokenizeText(currType), tokenizeText(candType));
    weightedSum += 24 * typeSim;
    if (typeSim >= 0.4) {
      matchedSignals.push(`Related incident type (${candidate.incidentType})`);
    }
  }

  // 2. Error category (weight 10)
  totalWeight += 10;
  if (current.errorCategory.trim().toLowerCase() === candidate.errorCategory.trim().toLowerCase()) {
    weightedSum += 10;
    matchedSignals.push(`Same error category (${candidate.errorCategory})`);
  }

  // 3. Affected service / website identifier (weight 12)
  totalWeight += 12;
  const currSvc = current.serviceIdentifier.trim().toLowerCase();
  const candSvc = candidate.serviceIdentifier.trim().toLowerCase();
  if (currSvc === candSvc) {
    weightedSum += 12;
    matchedSignals.push(`Same affected service (${candidate.serviceIdentifier})`);
  } else {
    const svcSim = jaccardSimilarity(tokenizeText(currSvc), tokenizeText(candSvc));
    weightedSum += 12 * svcSim;
    if (svcSim >= 0.4) {
      matchedSignals.push(`Overlapping service context (${candidate.serviceIdentifier})`);
    }
  }

  // 4. Error logs similarity (weight 18)
  const currLogTokens = tokenizeText(current.errorLogs);
  const candLogTokens = tokenizeText(candidate.errorLogs);
  if (currLogTokens.size > 0 && candLogTokens.size > 0) {
    totalWeight += 18;
    const logSim = jaccardSimilarity(currLogTokens, candLogTokens);
    weightedSum += 18 * logSim;
    if (logSim >= 0.35) {
      matchedSignals.push(`Matching error log signatures (${Math.round(logSim * 100)}% overlap)`);
    }
  }

  // 5. Stack trace similarity (weight 12, only when both present)
  if (current.stackTrace && candidate.stackTrace) {
    const currStackTokens = tokenizeText(current.stackTrace);
    const candStackTokens = tokenizeText(candidate.stackTrace);
    if (currStackTokens.size > 0 && candStackTokens.size > 0) {
      totalWeight += 12;
      const stackSim = jaccardSimilarity(currStackTokens, candStackTokens);
      weightedSum += 12 * stackSim;
      if (stackSim >= 0.35) {
        matchedSignals.push(`Similar stack trace frames (${Math.round(stackSim * 100)}% overlap)`);
      }
    }
  }

  // 6. Root cause similarity (weight 16, only when both present)
  if (current.identifiedRootCause && candidate.identifiedRootCause) {
    const currRcTokens = tokenizeText(current.identifiedRootCause);
    const candRcTokens = tokenizeText(candidate.identifiedRootCause);
    if (currRcTokens.size > 0 && candRcTokens.size > 0) {
      totalWeight += 16;
      const rcSim = jaccardSimilarity(currRcTokens, candRcTokens);
      weightedSum += 16 * rcSim;
      if (rcSim >= 0.35) {
        matchedSignals.push(`Aligned root cause evidence (${Math.round(rcSim * 100)}% overlap)`);
      }
    }
  }

  // 7. CPU usage pattern (weight 4, when both present)
  const cpuProx = numericProximityScore(current.cpuUsage, candidate.cpuUsage);
  if (cpuProx !== null) {
    totalWeight += 4;
    weightedSum += 4 * cpuProx;
    if (cpuProx >= 0.65) {
      matchedSignals.push(
        `Comparable CPU load (current ${current.cpuUsage}% vs historical ${candidate.cpuUsage}%)`
      );
    }
  }

  // 8. Memory usage pattern (weight 4, when both present)
  const memProx = numericProximityScore(current.memoryUsage, candidate.memoryUsage);
  if (memProx !== null) {
    totalWeight += 4;
    weightedSum += 4 * memProx;
    if (memProx >= 0.65) {
      matchedSignals.push(
        `Comparable memory pressure (current ${current.memoryUsage}% vs historical ${candidate.memoryUsage}%)`
      );
    }
  }

  // Infrastructure / software version drift check
  if (
    current.softwareVersion &&
    candidate.softwareVersion &&
    current.softwareVersion.trim().toLowerCase() !== candidate.softwareVersion.trim().toLowerCase()
  ) {
    driftWarnings.push(
      `Software version changed (${candidate.softwareVersion} -> ${current.softwareVersion}); verify fix compatibility.`
    );
  }
  if (
    current.infrastructureContext &&
    candidate.infrastructureContext &&
    current.infrastructureContext.trim().toLowerCase() !==
      candidate.infrastructureContext.trim().toLowerCase()
  ) {
    driftWarnings.push(
      `Infrastructure context changed (${candidate.infrastructureContext} -> ${current.infrastructureContext}); confirm operational safety.`
    );
  }

  const rawScore = totalWeight > 0 ? (weightedSum / totalWeight) * 100 : 0;
  const similarityScore = Math.round(rawScore * 10) / 10;

  // Discard completely unrelated noise (< 25)
  if (similarityScore < 25) return null;

  const matchTier = classifySimilarityTier(similarityScore);
  const tierLabel =
    matchTier === 'EXACT'
      ? 'Exact historical match'
      : matchTier === 'PARTIAL'
        ? 'Partial similarity'
        : 'Weak similarity';

  const explanationParts = [
    `${tierLabel} (${similarityScore}%).`,
    matchedSignals.length > 0
      ? `Matched on: ${matchedSignals.slice(0, 4).join('; ')}.`
      : 'Limited overlapping telemetry signals.',
  ];
  if (candidate.recoveryActionPerformed) {
    explanationParts.push(
      `Prior recovery "${candidate.recoveryActionPerformed}" resulted in ${candidate.recoveryOutcome}.`
    );
  }

  return {
    incidentId: candidate.incidentId,
    incidentTimestamp: candidate.incidentTimestamp,
    serviceIdentifier: candidate.serviceIdentifier,
    incidentType: candidate.incidentType,
    errorCategory: candidate.errorCategory,
    errorSeverity: candidate.errorSeverity,
    identifiedRootCause: candidate.identifiedRootCause,
    recoveryActionPerformed: candidate.recoveryActionPerformed,
    recoveryOutcome: candidate.recoveryOutcome,
    recoveryDurationSec: candidate.recoveryDurationSec,
    cpuUsage: candidate.cpuUsage,
    memoryUsage: candidate.memoryUsage,
    similarityScore,
    matchTier,
    matchedSignals,
    similarityExplanation: explanationParts.join(' '),
    infrastructureDriftWarnings: driftWarnings,
  };
}

export function findSimilarHistoricalIncidents(
  current: IncidentMemoryRecord,
  history: IncidentMemoryRecord[],
  maxResults = 8
): SimilarIncidentMatch[] {
  const matches: SimilarIncidentMatch[] = [];
  for (const candidate of history) {
    const match = computeIncidentSimilarity(current, candidate);
    if (match) matches.push(match);
  }

  return matches
    .sort((a, b) => b.similarityScore - a.similarityScore || b.incidentTimestamp.localeCompare(a.incidentTimestamp))
    .slice(0, maxResults);
}

// ---------------------------------------------------------------------------
// Recovery Verification Engine (Before vs. After Real Health Indicators)
// ---------------------------------------------------------------------------

export interface RecoveryVerificationEvaluation {
  outcome: RecoveryVerificationOutcome;
  healthImproved: boolean;
  summary: string;
  failureReasons: string[];
  indicatorsDelta: string[];
  alternativeSuggested: string | null;
}

export function evaluateRecoveryVerification(
  pre: HealthIndicatorsSnapshot | null,
  post: HealthIndicatorsSnapshot | null,
  executionSucceeded: boolean,
  recoveryMethod?: string | null
): RecoveryVerificationEvaluation {
  const failureReasons: string[] = [];
  const indicatorsDelta: string[] = [];
  let positiveSignals = 0;
  let negativeSignals = 0;
  let checkedSignals = 0;

  if (!executionSucceeded) {
    failureReasons.push('Recovery action execution command returned an error or did not complete.');
  }

  if (!post) {
    return {
      outcome: executionSucceeded ? 'INCONCLUSIVE' : 'FAILED',
      healthImproved: false,
      summary: executionSucceeded
        ? 'Recovery action finished, but post-recovery health verification indicators were unavailable. Cannot confirm recovery solely from command execution.'
        : 'Recovery action failed during execution and no post-recovery health indicators were captured.',
      failureReasons:
        failureReasons.length > 0
          ? failureReasons
          : ['Post-recovery health verification data missing.'],
      indicatorsDelta,
      alternativeSuggested:
        'Capture live health telemetry (HTTP availability, error rate, CPU/memory, service status) and inspect application logs before re-attempting.',
    };
  }

  // 1. Website availability
  if (post.websiteAvailable !== null) {
    checkedSignals++;
    if (post.websiteAvailable) {
      if (pre?.websiteAvailable === false) {
        positiveSignals += 2;
        indicatorsDelta.push('Website availability restored (Offline -> Online)');
      } else {
        positiveSignals += 1;
        indicatorsDelta.push('Website remains reachable');
      }
    } else {
      negativeSignals += 2;
      failureReasons.push('Website remains unavailable after recovery attempt.');
      indicatorsDelta.push('Website availability: Offline');
    }
  }

  // 2. HTTP status code
  if (post.httpStatus !== null) {
    checkedSignals++;
    const postOk = post.httpStatus >= 200 && post.httpStatus < 400;
    const preBad = pre?.httpStatus !== null && pre?.httpStatus !== undefined && pre.httpStatus >= 500;
    if (postOk) {
      positiveSignals += preBad ? 2 : 1;
      indicatorsDelta.push(
        pre?.httpStatus !== null && pre?.httpStatus !== undefined
          ? `HTTP status improved (${pre.httpStatus} -> ${post.httpStatus})`
          : `HTTP status healthy (${post.httpStatus})`
      );
    } else {
      negativeSignals += 2;
      failureReasons.push(`HTTP endpoint still returning error status ${post.httpStatus}.`);
      indicatorsDelta.push(`HTTP status unhealthy (${post.httpStatus})`);
    }
  }

  // 3. Application health check
  if (post.appHealthy !== null) {
    checkedSignals++;
    if (post.appHealthy) {
      positiveSignals += pre?.appHealthy === false ? 2 : 1;
      indicatorsDelta.push(
        pre?.appHealthy === false
          ? 'Application health check recovered (Unhealthy -> Healthy)'
          : 'Application health check passing'
      );
    } else {
      negativeSignals += 2;
      failureReasons.push('Application health probe continues to report unhealthy state.');
      indicatorsDelta.push('Application health: Unhealthy');
    }
  }

  // 4. Service availability
  if (post.serviceAvailable !== null) {
    checkedSignals++;
    if (post.serviceAvailable) {
      positiveSignals += pre?.serviceAvailable === false ? 2 : 1;
      indicatorsDelta.push(
        pre?.serviceAvailable === false
          ? 'Target service availability restored'
          : 'Target service available'
      );
    } else {
      negativeSignals += 2;
      failureReasons.push('Target service remains unavailable after recovery.');
      indicatorsDelta.push('Target service: Unavailable');
    }
  }

  // 5. Error frequency
  if (post.errorFrequencyPerMin !== null) {
    checkedSignals++;
    if (pre?.errorFrequencyPerMin !== null && pre?.errorFrequencyPerMin !== undefined) {
      const drop = pre.errorFrequencyPerMin - post.errorFrequencyPerMin;
      if (post.errorFrequencyPerMin === 0 || (pre.errorFrequencyPerMin > 0 && drop / pre.errorFrequencyPerMin >= 0.5)) {
        positiveSignals += 2;
        indicatorsDelta.push(
          `Error frequency reduced (${pre.errorFrequencyPerMin}/min -> ${post.errorFrequencyPerMin}/min)`
        );
      } else if (post.errorFrequencyPerMin >= pre.errorFrequencyPerMin && post.errorFrequencyPerMin > 0) {
        negativeSignals += 2;
        failureReasons.push(
          `Error frequency did not decrease (${pre.errorFrequencyPerMin}/min -> ${post.errorFrequencyPerMin}/min).`
        );
        indicatorsDelta.push(
          `Error frequency persistent (${post.errorFrequencyPerMin}/min)`
        );
      } else {
        positiveSignals += 1;
        indicatorsDelta.push(
          `Error frequency slightly reduced (${pre.errorFrequencyPerMin}/min -> ${post.errorFrequencyPerMin}/min)`
        );
      }
    } else if (post.errorFrequencyPerMin === 0) {
      positiveSignals += 1;
      indicatorsDelta.push('Post-recovery error frequency at 0/min');
    } else {
      negativeSignals += 1;
      failureReasons.push(`Post-recovery errors continue at ${post.errorFrequencyPerMin}/min.`);
    }
  }

  // 6. CPU utilization
  if (post.cpuUtilizationPct !== null) {
    checkedSignals++;
    if (pre?.cpuUtilizationPct !== null && pre?.cpuUtilizationPct !== undefined) {
      const cpuDrop = pre.cpuUtilizationPct - post.cpuUtilizationPct;
      if (pre.cpuUtilizationPct >= 80 && post.cpuUtilizationPct < 75 && cpuDrop >= 10) {
        positiveSignals += 2;
        indicatorsDelta.push(
          `CPU utilization normalized (${pre.cpuUtilizationPct}% -> ${post.cpuUtilizationPct}%)`
        );
      } else if (post.cpuUtilizationPct >= 85) {
        negativeSignals += 2;
        failureReasons.push(
          `CPU utilization remains critically high (${post.cpuUtilizationPct}%).`
        );
        indicatorsDelta.push(`CPU remained high (${post.cpuUtilizationPct}%)`);
      } else if (cpuDrop > 5) {
        positiveSignals += 1;
        indicatorsDelta.push(
          `CPU decreased (${pre.cpuUtilizationPct}% -> ${post.cpuUtilizationPct}%)`
        );
      }
    } else if (post.cpuUtilizationPct >= 90) {
      negativeSignals += 2;
      failureReasons.push(`CPU utilization critical at ${post.cpuUtilizationPct}%.`);
    } else {
      positiveSignals += 1;
    }
  }

  // 7. Memory utilization
  if (post.memoryUtilizationPct !== null) {
    checkedSignals++;
    if (pre?.memoryUtilizationPct !== null && pre?.memoryUtilizationPct !== undefined) {
      const memDrop = pre.memoryUtilizationPct - post.memoryUtilizationPct;
      if (pre.memoryUtilizationPct >= 80 && post.memoryUtilizationPct < 75 && memDrop >= 10) {
        positiveSignals += 2;
        indicatorsDelta.push(
          `Memory usage normalized (${pre.memoryUtilizationPct}% -> ${post.memoryUtilizationPct}%)`
        );
      } else if (post.memoryUtilizationPct >= 88) {
        negativeSignals += 2;
        failureReasons.push(
          `Memory usage remains critically elevated (${post.memoryUtilizationPct}%).`
        );
        indicatorsDelta.push(`Memory remained high (${post.memoryUtilizationPct}%)`);
      } else if (memDrop > 5) {
        positiveSignals += 1;
        indicatorsDelta.push(
          `Memory decreased (${pre.memoryUtilizationPct}% -> ${post.memoryUtilizationPct}%)`
        );
      }
    } else if (post.memoryUtilizationPct >= 90) {
      negativeSignals += 2;
      failureReasons.push(`Memory usage critical at ${post.memoryUtilizationPct}%.`);
    } else {
      positiveSignals += 1;
    }
  }

  // 8. Relevant post-recovery error logs
  if (post.logErrorSummary && /(fatal|exception|timeout|refused|crash|oom|502|503|500)/i.test(post.logErrorSummary)) {
    checkedSignals++;
    negativeSignals += 1;
    failureReasons.push(`Post-recovery logs still show active error signals: ${post.logErrorSummary.slice(0, 140)}`);
  }

  if (checkedSignals === 0) {
    return {
      outcome: executionSucceeded ? 'INCONCLUSIVE' : 'FAILED',
      healthImproved: false,
      summary: executionSucceeded
        ? 'Command succeeded, but no measurable health indicators were supplied to verify actual recovery.'
        : 'Command failed with no post-recovery health telemetry.',
      failureReasons:
        failureReasons.length > 0
          ? failureReasons
          : ['No measurable health indicators were provided for verification.'],
      indicatorsDelta,
      alternativeSuggested:
        'Collect concrete HTTP, resource, and error-rate telemetry before confirming recovery.',
    };
  }

  // Strict rule: never mark SUCCESSFUL if command failed or negative health signals remain
  let outcome: RecoveryVerificationOutcome;
  let healthImproved = false;

  if (!executionSucceeded) {
    outcome = positiveSignals > 0 && negativeSignals === 0 ? 'PARTIALLY_SUCCESSFUL' : 'FAILED';
    healthImproved = positiveSignals > negativeSignals && positiveSignals > 0;
  } else if (negativeSignals === 0 && positiveSignals > 0) {
    outcome = 'SUCCESSFUL';
    healthImproved = true;
  } else if (positiveSignals > 0 && negativeSignals > 0) {
    outcome = 'PARTIALLY_SUCCESSFUL';
    healthImproved = true;
  } else {
    outcome = 'FAILED';
    healthImproved = false;
  }

  const alternativeSuggested =
    outcome === 'SUCCESSFUL'
      ? null
      : suggestAlternativeAfterFailure(recoveryMethod ?? '', failureReasons);

  const summary =
    outcome === 'SUCCESSFUL'
      ? `Verified recovery successful across ${checkedSignals} health indicator(s): ${indicatorsDelta.slice(0, 3).join('; ')}.`
      : outcome === 'PARTIALLY_SUCCESSFUL'
        ? `Partial recovery observed (${indicatorsDelta.slice(0, 2).join('; ')}), but unresolved issues remain: ${failureReasons[0] ?? 'check system telemetry'}.`
        : `Recovery verification FAILED despite ${executionSucceeded ? 'command completion' : 'command error'}: ${failureReasons.slice(0, 2).join(' ')}`;

  return {
    outcome,
    healthImproved,
    summary,
    failureReasons,
    indicatorsDelta,
    alternativeSuggested,
  };
}

function suggestAlternativeAfterFailure(method: string, failureReasons: string[]): string {
  const lower = `${method} ${failureReasons.join(' ')}`.toLowerCase();
  if (lower.includes('restart')) {
    return 'Avoid repeating service restart blindly; inspect configuration, connection pools, dependency credentials, or roll back recent changes.';
  }
  if (lower.includes('database') || lower.includes('connection') || lower.includes('pool')) {
    return 'Investigate database credentials, network ACLs, connection pool limits, and active lock contention before further automated restarts.';
  }
  if (lower.includes('cpu') || lower.includes('memory') || lower.includes('oom')) {
    return 'Profile active worker processes, check for runaway background jobs or memory leaks, and evaluate scaling or rollback of recent deployment.';
  }
  return 'Escalate for targeted configuration/code inspection or reversible deployment rollback rather than repeating the failed recovery action.';
}

// ---------------------------------------------------------------------------
// Intelligent Recovery Recommendation Engine (Evidence-Based, Honest Sample Size)
// ---------------------------------------------------------------------------

export interface RecommendationBuildOptions {
  learningEnabled: boolean;
  allowedOperations?: string[];
  currentDiagnosticEvidence?: string | null;
}

export function buildAdaptiveRecommendation(
  current: IncidentMemoryRecord,
  similarMatches: SimilarIncidentMatch[],
  effectivenessRows: RecoveryEffectivenessRecord[],
  attemptsByIncident: Map<string, RecoveryAttemptRecord[]>,
  options: RecommendationBuildOptions
): AdaptiveRecommendation {
  const now = new Date().toISOString();
  const retrievalNote =
    'Retrieval-based Operational Memory (SQLite). Historical incidents are analyzed as supporting evidence—not automatic guarantees—and no foundation model weights are retrained.';

  if (!options.learningEnabled) {
    return {
      incidentId: current.incidentId,
      generatedAt: now,
      learningEnabled: false,
      disabledNotice:
        'LEARNING AGENT is currently disabled. Historical SQLite records are preserved, and HAWKEYE will rely exclusively on current diagnostic evidence.',
      hasHistoricalEvidence: false,
      similarIncidentsCount: 0,
      exactMatchesCount: 0,
      partialMatchesCount: 0,
      weakMatchesCount: 0,
      recommendedRecovery: null,
      alternativeStrategies: [],
      rationale:
        'Adaptive Intelligence recommendations are paused while the Learning Agent is disabled.',
      evidenceSummary: 'No adaptive lookup executed because Learning Agent is disabled.',
      sampleSize: 0,
      historicalSuccessRatePct: null,
      uncertaintyNotice: null,
      requiresHumanInvestigation: false,
      humanInvestigationReason: null,
      previouslyFailedMethods: [],
      behaviorChangeNotes: [],
      safetyChecks: ['Proceed with HAWKEYE live diagnostics and standard authorization checks.'],
      similarIncidents: [],
      retrievalNote,
      modelRefined: false,
    };
  }

  const exactMatches = similarMatches.filter((m) => m.matchTier === 'EXACT');
  const partialMatches = similarMatches.filter((m) => m.matchTier === 'PARTIAL');
  const weakMatches = similarMatches.filter((m) => m.matchTier === 'WEAK');

  // Scenario C: No meaningful historical matches
  if (similarMatches.length === 0) {
    return {
      incidentId: current.incidentId,
      generatedAt: now,
      learningEnabled: true,
      disabledNotice: null,
      hasHistoricalEvidence: false,
      similarIncidentsCount: 0,
      exactMatchesCount: 0,
      partialMatchesCount: 0,
      weakMatchesCount: 0,
      recommendedRecovery: null,
      alternativeStrategies: [
        'Rely on HAWKEYE current Root Cause Analysis and AI Debugging evidence.',
        'Validate any proposed fix in an isolated sandbox or staging environment with rollback prepared.',
      ],
      rationale:
        'No sufficiently similar historical incidents were found in SQLite Operational Memory. HAWKEYE should rely on current diagnostic evidence and record the verified outcome so future similar incidents benefit from this case.',
      evidenceSummary: '0 similar historical incidents found in SQLite Operational Memory.',
      sampleSize: 0,
      historicalSuccessRatePct: null,
      uncertaintyNotice:
        'Insufficient historical evidence (sample size n = 0). Recommendations carry high uncertainty until verified outcomes are recorded.',
      requiresHumanInvestigation: current.errorSeverity === 'CRITICAL',
      humanInvestigationReason:
        current.errorSeverity === 'CRITICAL'
          ? 'Critical incident with no prior verified recovery precedent in Operational Memory.'
          : null,
      previouslyFailedMethods: [],
      behaviorChangeNotes: ['First observed occurrence of this incident pattern in operational memory.'],
      safetyChecks: [
        'Confirm root cause with live telemetry and logs before applying any repair.',
        'Verify authorization scope and create a backup/rollback point prior to execution.',
      ],
      similarIncidents: [],
      retrievalNote,
      modelRefined: false,
    };
  }

  // Aggregate candidate recovery methods from similar incidents + recovery_attempts
  interface MethodScoreBucket {
    method: string;
    weightedSuccess: number;
    weightedFailure: number;
    successfulCount: number;
    partialCount: number;
    failedCount: number;
    inconclusiveCount: number;
    totalAttempts: number;
    durationSum: number;
    durationCount: number;
    lastFailureReason: string;
    supportingIncidents: string[];
  }

  const methodBuckets = new Map<string, MethodScoreBucket>();

  const addObservation = (
    method: string,
    outcome: RecoveryVerificationOutcome,
    similarityWeight: number,
    durationSec: number | null,
    incidentId: string,
    failureReason?: string
  ) => {
    const cleanMethod = method.trim();
    if (!cleanMethod) return;
    const bucket = methodBuckets.get(cleanMethod) ?? {
      method: cleanMethod,
      weightedSuccess: 0,
      weightedFailure: 0,
      successfulCount: 0,
      partialCount: 0,
      failedCount: 0,
      inconclusiveCount: 0,
      totalAttempts: 0,
      durationSum: 0,
      durationCount: 0,
      lastFailureReason: '',
      supportingIncidents: [],
    };
    bucket.totalAttempts += 1;
    if (outcome === 'SUCCESSFUL') {
      bucket.successfulCount += 1;
      bucket.weightedSuccess += similarityWeight;
    } else if (outcome === 'PARTIALLY_SUCCESSFUL') {
      bucket.partialCount += 1;
      bucket.weightedSuccess += similarityWeight * 0.45;
      bucket.weightedFailure += similarityWeight * 0.35;
    } else if (outcome === 'FAILED') {
      bucket.failedCount += 1;
      bucket.weightedFailure += similarityWeight;
      if (failureReason) bucket.lastFailureReason = failureReason;
    } else {
      bucket.inconclusiveCount += 1;
    }
    if (durationSec !== null && durationSec >= 0) {
      bucket.durationSum += durationSec;
      bucket.durationCount += 1;
    }
    if (!bucket.supportingIncidents.includes(incidentId)) {
      bucket.supportingIncidents.push(incidentId);
    }
    methodBuckets.set(cleanMethod, bucket);
  };

  for (const match of similarMatches) {
    const simWeight = match.similarityScore / 100;
    const attempts = attemptsByIncident.get(match.incidentId) ?? [];
    if (attempts.length > 0) {
      for (const att of attempts) {
        addObservation(
          att.recoveryMethod,
          att.verificationOutcome,
          simWeight,
          att.durationSec,
          match.incidentId,
          att.failureReasons[0] || att.verificationSummary
        );
      }
    } else if (
      match.recoveryActionPerformed &&
      (match.recoveryOutcome === 'SUCCESSFUL' ||
        match.recoveryOutcome === 'PARTIALLY_SUCCESSFUL' ||
        match.recoveryOutcome === 'FAILED' ||
        match.recoveryOutcome === 'INCONCLUSIVE')
    ) {
      addObservation(
        match.recoveryActionPerformed,
        match.recoveryOutcome,
        simWeight,
        match.recoveryDurationSec,
        match.incidentId,
        match.recoveryOutcome === 'FAILED' ? 'Historical verification reported failure.' : undefined
      );
    }
  }

  // Merge broader effectiveness stats for the same incidentType if not already represented
  const typeEffectiveness = effectivenessRows.filter(
    (e) => e.incidentType.toLowerCase() === current.incidentType.toLowerCase()
  );

  const previouslyFailedMethods: FailedMethodWarning[] = [];
  const rankedCandidates: Array<{
    bucket: MethodScoreBucket;
    successRatePct: number;
    avgDurationSec: number | null;
    compositeScore: number;
  }> = [];

  for (const bucket of methodBuckets.values()) {
    const successRatePct =
      bucket.totalAttempts > 0
        ? Math.round((bucket.successfulCount / bucket.totalAttempts) * 1000) / 10
        : 0;
    const avgDurationSec =
      bucket.durationCount > 0
        ? Math.round((bucket.durationSum / bucket.durationCount) * 10) / 10
        : null;

    if (bucket.failedCount > 0 && bucket.failedCount >= bucket.successfulCount) {
      previouslyFailedMethods.push({
        recoveryMethod: bucket.method,
        failedCount: bucket.failedCount,
        totalAttempts: bucket.totalAttempts,
        lastFailureReason:
          bucket.lastFailureReason || 'Previous recovery verification did not resolve incident.',
        cautionNote:
          'Avoid blindly repeating this previously failed recovery unless new current diagnostic evidence specifically validates it under changed conditions.',
      });
    }

    // Score prefers verified successes, penalizes failures, favors faster duration mildly
    const durationBonus = avgDurationSec !== null && avgDurationSec <= 60 ? 5 : 0;
    const compositeScore =
      bucket.weightedSuccess * 100 - bucket.weightedFailure * 120 + durationBonus;

    rankedCandidates.push({
      bucket,
      successRatePct,
      avgDurationSec,
      compositeScore,
    });
  }

  rankedCandidates.sort((a, b) => b.compositeScore - a.compositeScore);

  const viableWinner = rankedCandidates.find(
    (c) => c.bucket.successfulCount > 0 && c.bucket.successfulCount > c.bucket.failedCount
  );

  const totalObservedAttempts = Array.from(methodBuckets.values()).reduce(
    (sum, b) => sum + b.totalAttempts,
    0
  );

  const behaviorChangeNotes: string[] = [];
  const driftWarnings = similarMatches.flatMap((m) => m.infrastructureDriftWarnings);
  if (driftWarnings.length > 0) {
    behaviorChangeNotes.push(...Array.from(new Set(driftWarnings)).slice(0, 3));
  }
  if (similarMatches.length >= 2) {
    const avgHistCpu = similarMatches
      .map((m) => m.cpuUsage)
      .filter((v): v is number => v !== null);
    if (avgHistCpu.length > 0 && current.cpuUsage !== null) {
      const meanCpu = avgHistCpu.reduce((a, b) => a + b, 0) / avgHistCpu.length;
      if (Math.abs(current.cpuUsage - meanCpu) >= 25) {
        behaviorChangeNotes.push(
          `CPU utilization diverges from similar historical incidents (current ${current.cpuUsage}% vs historical avg ${Math.round(meanCpu)}%).`
        );
      }
    }
  }

  const alternativeStrategies: string[] = [];
  for (const cand of rankedCandidates) {
    if (
      cand !== viableWinner &&
      cand.bucket.successfulCount > 0 &&
      cand.bucket.successfulCount >= cand.bucket.failedCount
    ) {
      alternativeStrategies.push(
        `${cand.bucket.method} (${cand.successRatePct}% historical success across n=${cand.bucket.totalAttempts})`
      );
    }
  }

  // Add context-appropriate alternatives when previous methods failed
  if (previouslyFailedMethods.length > 0 && !viableWinner) {
    alternativeStrategies.push(
      'Investigate configuration parameters, dependency health, and recent deployment diffs instead of repeating previously failed actions.'
    );
    alternativeStrategies.push(
      'Validate root cause with targeted debugging diagnostics and prepare a reversible configuration restore or deployment rollback.'
    );
  }

  let recommendedRecovery: string | null = null;
  let historicalSuccessRatePct: number | null = null;
  let sampleSize = totalObservedAttempts;
  let requiresHumanInvestigation = false;
  let humanInvestigationReason: string | null = null;
  let rationale = '';

  if (viableWinner) {
    const b = viableWinner.bucket;
    recommendedRecovery = b.method;
    historicalSuccessRatePct = viableWinner.successRatePct;
    sampleSize = b.totalAttempts;
    const durationPhrase =
      viableWinner.avgDurationSec !== null
        ? ` with average recovery duration of ${viableWinner.avgDurationSec}s`
        : '';

    rationale =
      `Historical evidence supports considering "${b.method}" (${b.successfulCount}/${b.totalAttempts} verified successful attempts, ${viableWinner.successRatePct}%${durationPhrase}) based on ${similarMatches.length} similar historical incident(s). ` +
      `Verify that current root cause, permissions, and system conditions match before executing—historical success is supporting evidence, not a guarantee.`;

    if (previouslyFailedMethods.length > 0) {
      rationale += ` Note: ${previouslyFailedMethods.map((f) => `"${f.recoveryMethod}"`).join(', ')} previously failed on similar incidents and should not be repeated blindly.`;
    }
  } else if (previouslyFailedMethods.length > 0) {
    recommendedRecovery = null;
    const failedSummary = previouslyFailedMethods
      .map((f) => `"${f.recoveryMethod}" (${f.failedCount}/${f.totalAttempts} failed)`)
      .join(', ');
    historicalSuccessRatePct = 0;
    requiresHumanInvestigation = true;
    humanInvestigationReason = `Previously attempted recovery method(s) failed on similar historical incidents (${failedSummary}) with no verified successful precedent yet.`;
    rationale =
      `Found ${similarMatches.length} similar historical incident(s), but prior recovery attempts (${failedSummary}) failed verification. ` +
      `Do not blindly repeat failed recoveries; investigate root cause configuration/dependencies or apply a verified alternative strategy. ` +
      `If new current diagnostic evidence uniquely justifies a previously failed action under changed conditions, verify safely with human oversight.`;
  } else {
    recommendedRecovery = null;
    requiresHumanInvestigation = current.errorSeverity === 'CRITICAL' || current.errorSeverity === 'HIGH';
    humanInvestigationReason = requiresHumanInvestigation
      ? 'Similar historical incidents exist, but none have verified recovery outcomes recorded yet.'
      : null;
    rationale = `Found ${similarMatches.length} similar historical incident(s) in SQLite Operational Memory, but no verified recovery outcomes have been recorded for them yet. Rely on HAWKEYE current diagnostics and record verification feedback after recovery.`;
  }

  // Flag uncertainty honestly when sample size is small or only weak matches exist
  const uncertaintyParts: string[] = [];
  if (sampleSize > 0 && sampleSize < 3) {
    uncertaintyParts.push(
      `Small historical sample size (n = ${sampleSize}); treat success rate as preliminary evidence rather than statistical certainty.`
    );
  }
  if (exactMatches.length === 0 && partialMatches.length === 0 && weakMatches.length > 0) {
    uncertaintyParts.push(
      `Only weak historical similarity matches (${weakMatches.length}) were found; confirm current root cause independently.`
    );
  }
  if (driftWarnings.length > 0) {
    uncertaintyParts.push('Environment or software version drift detected since historical incidents.');
  }

  const safetyChecks = [
    'Verify current root cause matches the historical incident conditions before applying recovery.',
    'Confirm target service authorization and allowed repair operations.',
    'Ensure reversible backup/rollback path exists before execution.',
    'Verify actual post-recovery health indicators (HTTP status, error frequency, CPU/memory, service availability) rather than command exit status alone.',
  ];

  if (options.allowedOperations && options.allowedOperations.length > 0) {
    safetyChecks.push(`Authorized operations in scope: ${options.allowedOperations.join(', ')}.`);
  }

  if (typeEffectiveness.length > 0 && alternativeStrategies.length === 0) {
    for (const eff of typeEffectiveness.slice(0, 2)) {
      if (eff.recoveryMethod !== recommendedRecovery && eff.successfulCount > 0) {
        alternativeStrategies.push(
          `${eff.recoveryMethod} (${eff.successRatePct}% across ${eff.totalAttempts} attempt(s) for ${eff.incidentType})`
        );
      }
    }
  }

  const evidenceSummary =
    `Analyzed ${similarMatches.length} similar incident(s) ` +
    `(${exactMatches.length} exact, ${partialMatches.length} partial, ${weakMatches.length} weak). ` +
    (previouslyFailedMethods.length > 0
      ? `Identified ${previouslyFailedMethods.length} previously failed recovery pattern(s).`
      : 'No recurring failed recovery methods flagged.');

  return {
    incidentId: current.incidentId,
    generatedAt: now,
    learningEnabled: true,
    disabledNotice: null,
    hasHistoricalEvidence: true,
    similarIncidentsCount: similarMatches.length,
    exactMatchesCount: exactMatches.length,
    partialMatchesCount: partialMatches.length,
    weakMatchesCount: weakMatches.length,
    recommendedRecovery,
    alternativeStrategies: alternativeStrategies.slice(0, 4),
    rationale,
    evidenceSummary,
    sampleSize,
    historicalSuccessRatePct,
    uncertaintyNotice: uncertaintyParts.length > 0 ? uncertaintyParts.join(' ') : null,
    requiresHumanInvestigation,
    humanInvestigationReason,
    previouslyFailedMethods,
    behaviorChangeNotes,
    safetyChecks,
    similarIncidents: similarMatches,
    retrievalNote,
    modelRefined: false,
  };
}

// ---------------------------------------------------------------------------
// Derive Learning Insights strictly from actual SQLite records
// ---------------------------------------------------------------------------

export function deriveLearningInsights(
  incidents: IncidentMemoryRecord[],
  effectiveness: RecoveryEffectivenessRecord[]
): Array<Omit<LearningInsightRecord, 'id' | 'mode' | 'projectId' | 'updatedAt'>> {
  const insights: Array<Omit<LearningInsightRecord, 'id' | 'mode' | 'projectId' | 'updatedAt'>> = [];

  // 1. Recurring Root Causes
  const rootCauseGroups = new Map<string, IncidentMemoryRecord[]>();
  for (const inc of incidents) {
    if (!inc.identifiedRootCause || !inc.identifiedRootCause.trim()) continue;
    const key = inc.identifiedRootCause.trim().toLowerCase();
    const list = rootCauseGroups.get(key) ?? [];
    list.push(inc);
    rootCauseGroups.set(key, list);
  }

  for (const [, group] of rootCauseGroups.entries()) {
    if (group.length < 2) continue;
    const rep = group[0];
    const resolved = group.filter((g) => g.recoveryOutcome === 'SUCCESSFUL').length;
    const rate = Math.round((resolved / group.length) * 1000) / 10;
    insights.push({
      insightKey: `rc:${rep.incidentType.toLowerCase()}:${(rep.identifiedRootCause ?? '').slice(0, 60).toLowerCase()}`,
      insightType: 'RECURRING_ROOT_CAUSE',
      title: `Repeated Root Cause: ${rep.incidentType}`,
      summary: `"${rep.identifiedRootCause}" occurred ${group.length} times across ${new Set(group.map((g) => g.serviceIdentifier)).size} service(s). ${resolved}/${group.length} verified resolved.`,
      incidentType: rep.incidentType,
      rootCause: rep.identifiedRootCause,
      recoveryMethod: rep.recoveryActionPerformed,
      supportingIncidentIds: group.map((g) => g.incidentId),
      sampleSize: group.length,
      successRatePct: rate,
      confidenceNote:
        group.length < 3
          ? `Preliminary pattern (n=${group.length}); monitor for structural fix.`
          : `Confirmed recurring pattern across n=${group.length} incidents; consider permanent architectural remediation.`,
    });
  }

  // 2. Successful & Failed Recovery Patterns from recovery_effectiveness
  for (const eff of effectiveness) {
    const relatedIds = incidents
      .filter(
        (i) =>
          i.incidentType === eff.incidentType &&
          i.recoveryActionPerformed === eff.recoveryMethod
      )
      .map((i) => i.incidentId);

    if (eff.successfulCount > 0 && eff.successRatePct >= 50) {
      insights.push({
        insightKey: `succ:${eff.incidentType.toLowerCase()}:${eff.recoveryMethod.toLowerCase()}`,
        insightType: 'SUCCESSFUL_RECOVERY_PATTERN',
        title: `Effective Recovery: ${eff.recoveryMethod}`,
        summary: `Verified successful in ${eff.successfulCount}/${eff.totalAttempts} attempts (${eff.successRatePct}%) for ${eff.incidentType}${eff.avgDurationSec !== null ? ` (avg ${eff.avgDurationSec}s)` : ''}.`,
        incidentType: eff.incidentType,
        rootCause: null,
        recoveryMethod: eff.recoveryMethod,
        supportingIncidentIds: relatedIds,
        sampleSize: eff.totalAttempts,
        successRatePct: eff.successRatePct,
        confidenceNote:
          eff.totalAttempts < 3
            ? `Small sample (n=${eff.totalAttempts}); verify current conditions before applying.`
            : `Established operational evidence across n=${eff.totalAttempts} verified attempts.`,
      });
    } else if (eff.failedCount > 0) {
      insights.push({
        insightKey: `fail:${eff.incidentType.toLowerCase()}:${eff.recoveryMethod.toLowerCase()}`,
        insightType: 'FAILED_RECOVERY_WARNING',
        title: `Caution on Failed Recovery: ${eff.recoveryMethod}`,
        summary: `Failed verification in ${eff.failedCount}/${eff.totalAttempts} attempts (${eff.successRatePct}% success) for ${eff.incidentType}. Avoid repeating without new root-cause evidence.`,
        incidentType: eff.incidentType,
        rootCause: null,
        recoveryMethod: eff.recoveryMethod,
        supportingIncidentIds: relatedIds,
        sampleSize: eff.totalAttempts,
        successRatePct: eff.successRatePct,
        confidenceNote: `Verified failure evidence across n=${eff.totalAttempts} attempt(s); prefer alternative investigation.`,
      });
    }
  }

  return insights.slice(0, 30);
}
