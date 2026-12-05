import type {
  ComponentCategory,
  DashboardCharts,
  DashboardMetrics,
  FixHistoryEntry,
  Incident,
  IncidentStatus,
  NormalizedLog,
  OperatingMode,
  PerformanceSnapshot,
  RepairRecord,
  SimilarHistoricalFix,
} from '../../shared/types.ts';

const COMPONENTS: ComponentCategory[] = [
  'Frontend',
  'Backend',
  'API',
  'Database',
  'Authentication',
  'Server',
];

export function computeDashboardMetrics(
  mode: OperatingMode,
  logs: NormalizedLog[],
  incidents: Incident[],
  repairs: RepairRecord[],
  snapshots: PerformanceSnapshot[]
): DashboardMetrics {
  const modeLogs = logs.filter((l) => l.mode === mode);
  const modeIncidents = incidents.filter((i) => i.mode === mode);
  const modeRepairs = repairs.filter((r) => r.mode === mode);
  const modeSnaps = snapshots.filter((s) => s.mode === mode);

  const totalErrors = modeLogs.reduce((acc, log) => acc + Math.max(1, log.duplicateCount), 0);
  const criticalErrors = modeLogs
    .filter((l) => l.level === 'CRITICAL')
    .reduce((acc, log) => acc + Math.max(1, log.duplicateCount), 0);

  const resolvedStatuses: IncidentStatus[] = ['VERIFIED', 'APPLIED'];
  const resolvedIncidents = modeIncidents.filter((i) => resolvedStatuses.includes(i.status)).length;
  const activeIncidents = modeIncidents.length - resolvedIncidents;

  const uptimeSamples = modeSnaps
    .map((s) => s.availabilityPct)
    .filter((v): v is number => typeof v === 'number');
  const websiteUptimePct =
    uptimeSamples.length > 0
      ? Number((uptimeSamples.reduce((a, b) => a + b, 0) / uptimeSamples.length).toFixed(2))
      : null;

  const responseSamples = modeSnaps
    .map((s) => s.responseTimeMs)
    .filter((v): v is number => typeof v === 'number');
  const avgResponseTimeMs =
    responseSamples.length > 0
      ? Math.round(responseSamples.reduce((a, b) => a + b, 0) / responseSamples.length)
      : null;

  const pendingRepairs = modeRepairs.filter((r) =>
    ['PROPOSED', 'BRANCH_CREATED', 'SANDBOX_APPLIED', 'TESTING', 'TESTS_PASSED', 'AWAITING_APPROVAL', 'APPROVED'].includes(
      r.status
    )
  ).length;

  const successfulRepairs = modeRepairs.filter((r) => r.status === 'VERIFIED').length;

  return {
    mode,
    isDemoData: mode === 'DEMO',
    totalErrors,
    criticalErrors,
    activeIncidents,
    resolvedIncidents,
    websiteUptimePct,
    avgResponseTimeMs,
    pendingRepairs,
    successfulRepairs,
  };
}

export function computeDashboardCharts(
  mode: OperatingMode,
  timeframe: 'hour' | 'day' | 'week' | 'month',
  logs: NormalizedLog[],
  repairs: RepairRecord[],
  snapshots: PerformanceSnapshot[]
): DashboardCharts {
  const modeLogs = logs.filter((l) => l.mode === mode);
  const modeRepairs = repairs.filter((r) => r.mode === mode);
  const modeSnaps = snapshots.filter((s) => s.mode === mode);

  const now = Date.now();
  const bucketCount = timeframe === 'hour' ? 12 : timeframe === 'day' ? 12 : timeframe === 'week' ? 7 : 10;
  const bucketMs =
    timeframe === 'hour'
      ? 5 * 60 * 1000
      : timeframe === 'day'
        ? 2 * 60 * 60 * 1000
        : timeframe === 'week'
          ? 24 * 60 * 60 * 1000
          : 3 * 24 * 60 * 60 * 1000;

  const startMs = now - bucketCount * bucketMs;
  const trendBuckets = Array.from({ length: bucketCount }, (_, idx) => {
    const ts = new Date(startMs + (idx + 1) * bucketMs);
    const label =
      timeframe === 'hour' || timeframe === 'day'
        ? ts.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
        : ts.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return {
      start: startMs + idx * bucketMs,
      end: startMs + (idx + 1) * bucketMs,
      bucket: label,
      critical: 0,
      warning: 0,
      informational: 0,
      total: 0,
    };
  });

  for (const log of modeLogs) {
    const t = new Date(log.timestamp).getTime();
    const count = Math.max(1, log.duplicateCount);
    let targetBucket = trendBuckets.find((b) => t >= b.start && t <= b.end);
    if (!targetBucket && trendBuckets.length > 0) {
      // Place slightly older or newest logs in edge bucket if within reasonable view window
      if (t > trendBuckets[trendBuckets.length - 1].end) {
        targetBucket = trendBuckets[trendBuckets.length - 1];
      } else if (timeframe === 'month') {
        targetBucket = trendBuckets[0];
      }
    }
    if (targetBucket) {
      if (log.level === 'CRITICAL' || log.level === 'HIGH') {
        targetBucket.critical += count;
      } else if (log.level === 'MEDIUM') {
        targetBucket.warning += count;
      } else {
        targetBucket.informational += count;
      }
      targetBucket.total += count;
    }
  }

  const severityDistribution: DashboardCharts['severityDistribution'] = [
    {
      severity: 'Critical',
      count: modeLogs.filter((l) => l.level === 'CRITICAL').reduce((s, l) => s + Math.max(1, l.duplicateCount), 0),
    },
    {
      severity: 'High',
      count: modeLogs.filter((l) => l.level === 'HIGH').reduce((s, l) => s + Math.max(1, l.duplicateCount), 0),
    },
    {
      severity: 'Medium',
      count: modeLogs.filter((l) => l.level === 'MEDIUM').reduce((s, l) => s + Math.max(1, l.duplicateCount), 0),
    },
    {
      severity: 'Low',
      count: modeLogs
        .filter((l) => l.level === 'LOW' || l.level === 'INFORMATIONAL')
        .reduce((s, l) => s + Math.max(1, l.duplicateCount), 0),
    },
  ];

  const errorsByComponent = COMPONENTS.map((component) => ({
    component,
    count: modeLogs
      .filter((l) => l.service === component)
      .reduce((sum, l) => sum + Math.max(1, l.duplicateCount), 0),
  }));

  const websitePerformance = [...modeSnaps]
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    .slice(-14)
    .map((s) => ({
      time: new Date(s.timestamp).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
      responseTimeMs: s.responseTimeMs ?? 0,
      apiLatencyMs: s.apiLatencyMs ?? 0,
      errorRatePct: s.httpErrorRatePct ?? 0,
    }));

  const repairStatistics: DashboardCharts['repairStatistics'] = [
    { stage: 'Generated', count: modeRepairs.length },
    { stage: 'Tested', count: modeRepairs.filter((r) => r.testResult !== null).length },
    { stage: 'Approved', count: modeRepairs.filter((r) => r.approvedAt !== null).length },
    { stage: 'Applied', count: modeRepairs.filter((r) => r.appliedAt !== null).length },
    { stage: 'Verified', count: modeRepairs.filter((r) => r.status === 'VERIFIED').length },
    { stage: 'Rolled Back', count: modeRepairs.filter((r) => r.status === 'ROLLED_BACK').length },
  ];

  const freqMap = new Map<string, { errorType: string; service: ComponentCategory; count: number }>();
  for (const log of modeLogs) {
    const key = `${log.errorType}::${log.service}`;
    const existing = freqMap.get(key);
    const add = Math.max(1, log.duplicateCount);
    if (existing) {
      existing.count += add;
    } else {
      freqMap.set(key, { errorType: log.errorType, service: log.service, count: add });
    }
  }
  const frequentErrors = Array.from(freqMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    mode,
    timeframe,
    errorTrends: trendBuckets.map(({ bucket, critical, warning, informational, total }) => ({
      bucket,
      critical,
      warning,
      informational,
      total,
    })),
    severityDistribution,
    errorsByComponent,
    websitePerformance,
    repairStatistics,
    frequentErrors,
  };
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2)
  );
}

/**
 * Evidence-based retrieval over verified historical fixes.
 * Never claims proof that a past fix will work on a new incident.
 */
export function findSimilarHistoricalFixes(
  incident: Pick<Incident, 'id' | 'errorType' | 'service' | 'errorMessage'>,
  history: FixHistoryEntry[],
  minScore = 0.28
): SimilarHistoricalFix[] {
  const incidentTokens = tokenize(`${incident.errorType} ${incident.errorMessage}`);

  const scored: SimilarHistoricalFix[] = [];
  for (const entry of history) {
    if (entry.incidentId === incident.id) continue;
    const entryTokens = tokenize(`${entry.errorType} ${entry.originalError} ${entry.rootCause}`);
    let intersection = 0;
    for (const tok of incidentTokens) {
      if (entryTokens.has(tok)) intersection++;
    }
    const union = new Set([...incidentTokens, ...entryTokens]).size || 1;
    let score = intersection / union;
    if (entry.errorType === incident.errorType) score += 0.25;
    if (entry.service === incident.service) score += 0.15;
    const clamped = Math.min(0.98, Number(score.toFixed(2)));
    if (clamped >= minScore) {
      scored.push({
        fixId: entry.id,
        incidentId: entry.incidentId,
        errorType: entry.errorType,
        service: entry.service,
        rootCause: entry.rootCause,
        repairAction: entry.repairAction,
        finalOutcome: entry.finalOutcome,
        similarityScore: Math.round(clamped * 100),
        disclaimer:
          'Historical similarity only — verify against current stack trace and sandbox tests before applying.',
      });
    }
  }

  return scored.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, 3);
}

export interface DiagnosticFlowStage {
  key: string;
  label: string;
  status: 'COMPLETED' | 'ACTIVE' | 'FAILED' | 'PENDING';
}

export function buildDiagnosticStages(incident: Incident, repair?: RepairRecord | null): DiagnosticFlowStage[] {
  const s = incident.status;
  const stageOrder = [
    { key: 'detected', label: 'Error Detected' },
    { key: 'analysis', label: 'Analysis' },
    { key: 'rca', label: 'Root Cause' },
    { key: 'solution', label: 'Solution' },
    { key: 'testing', label: 'Testing' },
    { key: 'repair', label: 'Repair' },
    { key: 'verification', label: 'Verification' },
  ];

  const completedIndex =
    s === 'VERIFIED'
      ? 7
      : s === 'APPLIED'
        ? 6
        : s === 'AWAITING_APPROVAL'
          ? 5
          : s === 'TESTING'
            ? 4
            : s === 'FIX_GENERATED'
              ? 4
              : s === 'ROOT_CAUSE_IDENTIFIED'
                ? 3
                : s === 'ANALYZING'
                  ? 1
                  : 1;

  return stageOrder.map((stage, idx) => {
    if (s === 'ROLLED_BACK' && idx === 5) {
      return { ...stage, status: 'FAILED' };
    }
    if (s === 'TEST_FAILED' && idx === 4) {
      return { ...stage, status: 'FAILED' };
    }
    if (s === 'REPAIR_FAILED' && idx === 5) {
      return { ...stage, status: 'FAILED' };
    }
    if (s === 'NEEDS_MORE_INFORMATION' && idx === 2) {
      return { ...stage, status: 'FAILED' };
    }
    if (idx < completedIndex) {
      return { ...stage, status: 'COMPLETED' };
    }
    if (idx === completedIndex) {
      if (s === 'ANALYZING' || s === 'TESTING' || s === 'AWAITING_APPROVAL') {
        return { ...stage, status: 'ACTIVE' };
      }
      if (repair?.status === 'APPROVED' && idx === 5) {
        return { ...stage, status: 'ACTIVE' };
      }
    }
    return { ...stage, status: 'PENDING' };
  });
}

const VALID_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  NEW: ['ANALYZING', 'NEEDS_MORE_INFORMATION'],
  ANALYZING: ['ROOT_CAUSE_IDENTIFIED', 'NEEDS_MORE_INFORMATION', 'REPAIR_FAILED'],
  NEEDS_MORE_INFORMATION: ['ANALYZING', 'ROOT_CAUSE_IDENTIFIED'],
  ROOT_CAUSE_IDENTIFIED: ['ANALYZING', 'FIX_GENERATED', 'NEEDS_MORE_INFORMATION'],
  FIX_GENERATED: ['TESTING', 'AWAITING_APPROVAL', 'ANALYZING'],
  TESTING: ['AWAITING_APPROVAL', 'TEST_FAILED', 'FIX_GENERATED'],
  TEST_FAILED: ['FIX_GENERATED', 'TESTING', 'ANALYZING'],
  AWAITING_APPROVAL: ['APPLIED', 'ROLLED_BACK', 'TESTING', 'REPAIR_FAILED'],
  APPLIED: ['VERIFIED', 'ROLLED_BACK', 'REPAIR_FAILED'],
  VERIFIED: ['ROLLED_BACK'],
  REPAIR_FAILED: ['FIX_GENERATED', 'ROLLED_BACK', 'ANALYZING'],
  ROLLED_BACK: ['ANALYZING', 'FIX_GENERATED'],
};

export function canTransitionIncidentStatus(from: IncidentStatus, to: IncidentStatus): boolean {
  if (from === to) return true;
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export function normalizeConfidenceScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  const scaled = score > 0 && score <= 1 ? score * 100 : score;
  return Math.max(0, Math.min(100, Math.round(scaled)));
}
