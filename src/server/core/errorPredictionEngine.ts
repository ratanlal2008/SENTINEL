import crypto from 'node:crypto';
import type {
  DebuggerSessionRecord,
  ErrorPredictionItem,
  Incident,
  IncidentMemoryRecord,
  NormalizedLog,
  OperatingMode,
  RealTimePredictionSnapshot,
  RecoveryEffectivenessRecord,
  WebsiteInvestigationReport,
} from '../../shared/types.ts';

export interface PredictionEngineInput {
  mode: OperatingMode;
  incidents: Incident[];
  logs: NormalizedLog[];
  memoryRecords: IncidentMemoryRecord[];
  effectivenessRecords: RecoveryEffectivenessRecord[];
  debuggerSessions: DebuggerSessionRecord[];
  websiteScans: WebsiteInvestigationReport[];
  nowMs?: number;
}

function makePredictionId(seed: string): string {
  return `pred_${crypto.createHash('sha1').update(seed).digest('hex').slice(0, 10)}`;
}

function clampPct(value: number): number {
  return Math.max(8, Math.min(96, Math.round(value)));
}

function riskFromLikelihoodAndSeverity(
  likelihoodPct: number,
  hasCritical: boolean
): ErrorPredictionItem['riskLevel'] {
  if ((hasCritical && likelihoodPct >= 65) || likelihoodPct >= 82) return 'CRITICAL';
  if (hasCritical || likelihoodPct >= 58) return 'HIGH';
  if (likelihoodPct >= 35) return 'MEDIUM';
  return 'LOW';
}

/**
 * Computes real-time predictive error forecasts strictly from observed Project Sentinel data:
 * active incidents, ingested logs, SQLite operational memory, recovery effectiveness,
 * Web/Android Application Debugger sessions, and Website URL scans.
 * Never fabricates synthetic alerts when no telemetry exists.
 */
export function computeRealTimeErrorPredictions(
  input: PredictionEngineInput
): RealTimePredictionSnapshot {
  const nowMs = input.nowMs ?? Date.now();
  const generatedAt = new Date(nowMs).toISOString();
  const window24hMs = 24 * 60 * 60 * 1000;

  const incidents = input.incidents.filter((i) => i.mode === input.mode);
  const logs = input.logs.filter((l) => l.mode === input.mode);
  const memory = input.memoryRecords.filter((m) => m.mode === input.mode);
  const effectiveness = input.effectivenessRecords.filter((e) => e.mode === input.mode);
  const sessions = input.debuggerSessions.filter((s) => s.mode === input.mode);
  const scans = input.websiteScans.filter((w) => w.mode === input.mode);

  const webSessions = sessions.filter((s) => s.platform === 'WEB');
  const androidSessions = sessions.filter((s) => s.platform === 'ANDROID');

  const connectedSourcesSummary = {
    incidentsTracked: incidents.length,
    sqliteMemoryRecords: memory.length,
    webDebuggerSessions: webSessions.length,
    androidDebuggerSessions: androidSessions.length,
    websiteScansTracked: scans.length,
  };

  const totalSignals =
    incidents.length + memory.length + sessions.length + scans.length + logs.length;

  if (totalSignals === 0) {
    return {
      mode: input.mode,
      overallRiskLevel: 'BASELINE',
      riskScore: 0,
      activeIncidentVelocityPerHour: 0,
      analyzedIncidentsCount: 0,
      debuggerSessionsCount: 0,
      predictions: [],
      connectedSourcesSummary,
      honestyNotice:
        'No telemetry, incidents, or debugger reports have been recorded yet in this mode. Real-time error predictions activate automatically as soon as logs, URL scans, or bug reports are analyzed.',
      generatedAt,
    };
  }

  // Compute incident velocity over last 24h
  const recentLogsCount = logs.filter((l) => {
    const t = new Date(l.timestamp).getTime();
    return !Number.isNaN(t) && nowMs - t <= window24hMs;
  }).length;
  const recentIncidentsCount = incidents.filter((inc) => {
    const t = new Date(inc.lastSeenAt || inc.createdAt).getTime();
    return !Number.isNaN(t) && nowMs - t <= window24hMs;
  }).length;
  const activeIncidentVelocityPerHour = Number(
    (Math.max(recentIncidentsCount, recentLogsCount / 4) / 24).toFixed(2)
  );

  const predictions: ErrorPredictionItem[] = [];

  // 1. Recurring Incident & SQLite Operational Memory Clusters
  const clusterMap = new Map<
    string,
    {
      errorType: string;
      service: string;
      sampleCount: number;
      openCount: number;
      criticalCount: number;
      failedRecoveries: number;
      incidentIds: string[];
      latestMs: number;
    }
  >();

  for (const inc of incidents) {
    const key = `${inc.errorType.toLowerCase()}|${inc.service.toLowerCase()}`;
    const existing = clusterMap.get(key) ?? {
      errorType: inc.errorType,
      service: inc.service,
      sampleCount: 0,
      openCount: 0,
      criticalCount: 0,
      failedRecoveries: 0,
      incidentIds: [],
      latestMs: 0,
    };
    existing.sampleCount += Math.max(1, inc.occurrenceCount > 3 ? 2 : 1);
    if (inc.status !== 'VERIFIED') existing.openCount += 1;
    if (inc.severity === 'CRITICAL' || inc.severity === 'HIGH') existing.criticalCount += 1;
    if (inc.status === 'REPAIR_FAILED' || inc.status === 'ROLLED_BACK' || inc.status === 'TEST_FAILED') {
      existing.failedRecoveries += 1;
    }
    if (!existing.incidentIds.includes(inc.id)) existing.incidentIds.push(inc.id);
    const t = new Date(inc.lastSeenAt || inc.updatedAt).getTime();
    if (!Number.isNaN(t) && t > existing.latestMs) existing.latestMs = t;
    clusterMap.set(key, existing);
  }

  for (const mem of memory) {
    const key = `${mem.incidentType.toLowerCase()}|${mem.serviceIdentifier.toLowerCase()}`;
    const existing = clusterMap.get(key);
    if (existing) {
      if (!existing.incidentIds.includes(mem.incidentId)) {
        existing.sampleCount += 1;
        existing.incidentIds.push(mem.incidentId);
      }
      if (mem.recoveryOutcome === 'FAILED') existing.failedRecoveries += 1;
    } else if (mem.recoveryOutcome === 'FAILED' || mem.errorSeverity === 'CRITICAL') {
      clusterMap.set(key, {
        errorType: mem.incidentType,
        service: mem.serviceIdentifier,
        sampleCount: 1,
        openCount: mem.recoveryOutcome === 'SUCCESSFUL' ? 0 : 1,
        criticalCount: mem.errorSeverity === 'CRITICAL' || mem.errorSeverity === 'HIGH' ? 1 : 0,
        failedRecoveries: mem.recoveryOutcome === 'FAILED' ? 1 : 0,
        incidentIds: [mem.incidentId],
        latestMs: new Date(mem.incidentTimestamp).getTime() || nowMs,
      });
    }
  }

  // Factor historical recovery failure rates from SQLite effectiveness table
  const failureRateByType = new Map<string, { failed: number; total: number }>();
  for (const eff of effectiveness) {
    const k = eff.incidentType.toLowerCase();
    const cur = failureRateByType.get(k) ?? { failed: 0, total: 0 };
    cur.failed += eff.failedCount;
    cur.total += eff.totalAttempts;
    failureRateByType.set(k, cur);
  }

  for (const cluster of clusterMap.values()) {
    if (cluster.openCount === 0 && cluster.sampleCount < 2 && cluster.failedRecoveries === 0) {
      continue;
    }
    const effStats = failureRateByType.get(cluster.errorType.toLowerCase());
    const failureRatio = effStats && effStats.total > 0 ? effStats.failed / effStats.total : 0;
    const isRecent = nowMs - cluster.latestMs <= window24hMs * 2;
    const rawLikelihood =
      26 +
      Math.min(28, cluster.sampleCount * 11) +
      (cluster.openCount > 0 ? 16 : 0) +
      (cluster.criticalCount > 0 ? 10 : 0) +
      Math.round(failureRatio * 18) +
      (isRecent ? 6 : 0);

    const likelihoodPct = clampPct(rawLikelihood);
    const isAndroid = /android|anr|tombstone|sigsegv|logcat/i.test(
      `${cluster.errorType} ${cluster.service}`
    );

    const signals: string[] = [
      `Observed ${cluster.sampleCount} recorded occurrence${cluster.sampleCount === 1 ? '' : 's'} across Sentinel telemetry & SQLite memory`,
    ];
    if (cluster.openCount > 0) {
      signals.push(`${cluster.openCount} active unresolved incident${cluster.openCount === 1 ? '' : 's'} still open`);
    }
    if (cluster.failedRecoveries > 0 || failureRatio > 0.25) {
      signals.push(`Prior recovery attempts recorded failures (${cluster.failedRecoveries} failed/rolled back)`);
    }

    predictions.push({
      id: makePredictionId(`cluster:${cluster.errorType}:${cluster.service}`),
      platform: isAndroid ? 'ANDROID' : 'WEB',
      riskLevel: riskFromLikelihoodAndSeverity(likelihoodPct, cluster.criticalCount > 0),
      title: `Likely recurrence of ${cluster.errorType}`,
      predictedErrorType: cluster.errorType,
      affectedTarget: cluster.service,
      likelihoodPct,
      timeHorizon: cluster.openCount > 0 ? 'Next 1–6 hours' : 'Next 24–48 hours',
      basedOnSampleSize: cluster.incidentIds.length,
      rationale: `Grounded in ${cluster.incidentIds.length} persisted incident record(s) in ${cluster.service}${
        cluster.openCount > 0 ? ' with active unresolved state' : ' showing repeat signatures'
      }.`,
      earlyWarningSignals: signals,
      preventiveActions: [
        `Open ${cluster.incidentIds[0]} in HAWKEYE to verify root cause and test a permanent fix`,
        'Compare historical recovery outcomes in Learning Agent before deploying changes',
      ],
      relatedIncidentIds: cluster.incidentIds.slice(0, 5),
      updatedAt: generatedAt,
    });
  }

  // 2. Android Application Debugger Crash / ANR / OOM Forecasts
  for (const session of androidSessions.slice(0, 6)) {
    const s = session.androidSummary;
    if (!s) continue;
    const targetPkg =
      session.androidMetadata?.packageName ||
      s.detectedPackages[0] ||
      session.targetLabel;

    if (s.oomCount > 0) {
      const likelihoodPct = clampPct(54 + Math.min(32, s.oomCount * 14));
      predictions.push({
        id: makePredictionId(`android-oom:${targetPkg}`),
        platform: 'ANDROID',
        riskLevel: riskFromLikelihoodAndSeverity(likelihoodPct, true),
        title: `Memory exhaustion (OOM) crash risk in ${targetPkg}`,
        predictedErrorType: 'OutOfMemoryError / Low Memory Termination',
        affectedTarget: targetPkg,
        likelihoodPct,
        timeHorizon: 'Next user session / high-memory screen transition',
        basedOnSampleSize: s.oomCount,
        rationale: `Detected ${s.oomCount} memory allocation / OOM event(s) in Android bug report (${s.deviceModel ?? 'Android device'}). Unbounded bitmaps, caches, or leaked Activity references commonly trigger repeat OOM crashes.`,
        earlyWarningSignals: [
          `${s.oomCount} OOM or low-memory events parsed from uploaded Android bug report`,
          `Target package: ${targetPkg}`,
        ],
        preventiveActions: [
          'Inspect Activity/Fragment lifecycle references with LeakCanary and cap image/bitmap cache sizes',
          'Move large payload parsing off heap spikes and test under Android Studio Memory Profiler',
        ],
        relatedIncidentIds: session.linkedIncidentIds,
        updatedAt: generatedAt,
      });
    }

    if (s.anrCount > 0) {
      const likelihoodPct = clampPct(50 + Math.min(34, s.anrCount * 15));
      predictions.push({
        id: makePredictionId(`android-anr:${targetPkg}`),
        platform: 'ANDROID',
        riskLevel: riskFromLikelihoodAndSeverity(likelihoodPct, true),
        title: `Main-thread UI freeze (ANR) recurrence risk in ${targetPkg}`,
        predictedErrorType: 'ANR (Application Not Responding)',
        affectedTarget: targetPkg,
        likelihoodPct,
        timeHorizon: 'Next heavy UI interaction or cold launch',
        basedOnSampleSize: s.anrCount,
        rationale: `Parsed ${s.anrCount} ANR trace(s) indicating main-thread contention or input dispatch timeout in ${targetPkg}.`,
        earlyWarningSignals: [
          `${s.anrCount} ANR event(s) detected in bug report`,
          `Android OS: ${s.androidVersion ?? 'Unknown'} · Device: ${s.deviceModel ?? 'Unknown'}`,
        ],
        preventiveActions: [
          'Offload disk I/O, SQLite queries, and JSON deserialization to Dispatchers.IO / background executors',
          'Enable StrictMode in debug builds to catch main-thread disk and network calls',
        ],
        relatedIncidentIds: session.linkedIncidentIds,
        updatedAt: generatedAt,
      });
    }

    if (s.fatalCrashCount > 0 || s.nativeCrashCount > 0) {
      const crashTotal = s.fatalCrashCount + s.nativeCrashCount;
      const topCrash = session.errors[0]?.exceptionType ?? 'Fatal Crash';
      const likelihoodPct = clampPct(48 + Math.min(36, crashTotal * 12));
      predictions.push({
        id: makePredictionId(`android-fatal:${targetPkg}:${topCrash}`),
        platform: 'ANDROID',
        riskLevel: riskFromLikelihoodAndSeverity(likelihoodPct, true),
        title: `Repeat ${topCrash} crash risk in ${targetPkg}`,
        predictedErrorType: topCrash,
        affectedTarget: targetPkg,
        likelihoodPct,
        timeHorizon: 'Ongoing until patched release rolls out',
        basedOnSampleSize: crashTotal,
        rationale: `Android bug report captured ${crashTotal} fatal/native crash signature(s) (${topCrash}) affecting ${targetPkg}.`,
        earlyWarningSignals: [
          `${s.fatalCrashCount} Java/Kotlin fatal exception(s), ${s.nativeCrashCount} native tombstone crash(es)`,
          session.errors[0]?.message.slice(0, 120) || 'Unhandled crash detected in Logcat',
        ],
        preventiveActions: [
          'Guard nullability and lifecycle state transitions along the captured crash stack trace',
          'Add regression instrumentation tests before publishing the next Play Store release',
        ],
        relatedIncidentIds: session.linkedIncidentIds,
        updatedAt: generatedAt,
      });
    }
  }

  // 3. Website Availability / Latency Degradation Signals from URL Scans
  const degradedScans = scans.filter(
    (s) => s.overallStatus !== 'Healthy' || (s.http.responseTimeMs ?? 0) > 1500
  );
  if (degradedScans.length > 0) {
    const latest = degradedScans[0];
    const isCritical =
      latest.overallStatus === 'Critical' ||
      latest.overallStatus === 'Unavailable' ||
      latest.overallStatus === 'Recovery Failed';
    const likelihoodPct = clampPct(42 + Math.min(36, degradedScans.length * 14) + (isCritical ? 14 : 0));
    predictions.push({
      id: makePredictionId(`web-scan:${latest.hostname}`),
      platform: 'WEB',
      riskLevel: riskFromLikelihoodAndSeverity(likelihoodPct, isCritical),
      title: `Availability or latency degradation risk on ${latest.hostname}`,
      predictedErrorType: `Website ${latest.overallStatus}`,
      affectedTarget: latest.hostname,
      likelihoodPct,
      timeHorizon: 'Next 1–12 hours',
      basedOnSampleSize: degradedScans.length,
      rationale: `${degradedScans.length} website scan(s) reported ${latest.overallStatus} (HTTP ${latest.http.statusCode ?? 'N/A'}, ${latest.http.responseTimeMs ?? 'N/A'}ms).`,
      earlyWarningSignals: [
        `Latest probe status: ${latest.overallStatus}`,
        `HTTP status: ${latest.http.statusCode ?? 'Unreachable'} · Response time: ${latest.http.responseTimeMs ?? 'N/A'}ms`,
      ],
      preventiveActions: [
        'Upload server & reverse-proxy logs in Web Application Debugger to isolate upstream bottlenecks',
        'Verify authorized recovery hooks in HAWKEYE for automated failover if errors escalate',
      ],
      relatedIncidentIds: latest.incidentId ? [latest.incidentId] : [],
      updatedAt: generatedAt,
    });
  }

  // Deduplicate predictions by ID and rank highest risk / likelihood first
  const deduped = Array.from(new Map(predictions.map((p) => [p.id, p])).values()).sort((a, b) => {
    const rank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    if (rank[b.riskLevel] !== rank[a.riskLevel]) return rank[b.riskLevel] - rank[a.riskLevel];
    return b.likelihoodPct - a.likelihoodPct;
  });

  const topPredictions = deduped.slice(0, 6);
  const maxLikelihood = topPredictions[0]?.likelihoodPct ?? 0;
  const criticalCount = topPredictions.filter((p) => p.riskLevel === 'CRITICAL').length;
  const highCount = topPredictions.filter((p) => p.riskLevel === 'HIGH').length;

  const riskScore =
    topPredictions.length === 0
      ? Math.min(18, incidents.length * 4)
      : Math.min(98, Math.round(maxLikelihood * 0.7 + criticalCount * 10 + highCount * 5));

  const overallRiskLevel: RealTimePredictionSnapshot['overallRiskLevel'] =
    criticalCount > 0 || riskScore >= 75
      ? 'CRITICAL'
      : highCount > 0 || riskScore >= 52
        ? 'HIGH'
        : riskScore >= 28
          ? 'MODERATE'
          : 'LOW';

  return {
    mode: input.mode,
    overallRiskLevel,
    riskScore,
    activeIncidentVelocityPerHour,
    analyzedIncidentsCount: incidents.length + memory.length,
    debuggerSessionsCount: sessions.length,
    predictions: topPredictions,
    connectedSourcesSummary,
    honestyNotice: `Predictions are calculated in real time from ${incidents.length} tracked incident(s), ${memory.length} SQLite operational memory record(s), ${sessions.length} debugger session(s), and ${scans.length} URL scan(s).`,
    generatedAt,
  };
}
