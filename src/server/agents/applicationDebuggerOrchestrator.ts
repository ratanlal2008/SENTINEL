import crypto from 'node:crypto';
import type {
  AdaptiveRecommendation,
  AndroidAppMetadata,
  ComponentCategory,
  DebuggerRootCauseAnalysis,
  DebuggerSessionRecord,
  Incident,
  NormalizedLog,
  OperatingMode,
  ParsedDiagnosticError,
  RealTimePredictionSnapshot,
  Severity,
  WebsiteInvestigationReport,
} from '../../shared/types.ts';
import {
  parseAndroidDiagnostics,
  parseWebDiagnostics,
  type UploadedDiagnosticFileInput,
} from '../core/applicationDebuggerParser.ts';
import { computeRealTimeErrorPredictions } from '../core/errorPredictionEngine.ts';
import { computeFingerprint } from '../core/logParser.ts';
import { sanitizeLogForLLM } from '../core/redaction.ts';
import { callGeminiStructuredJSON, isGeminiConfigured, Type } from '../geminiClient.ts';
import { publishStreamEvent, sentinelStore } from '../store/sentinelStore.ts';
import { learningAgent } from './learningAgent.ts';
import { runWebsiteUrlInvestigation } from './websiteInvestigationOrchestrator.ts';

function mapErrorCategoryToComponent(
  platform: 'WEB' | 'ANDROID',
  category: ParsedDiagnosticError['category']
): ComponentCategory {
  if (platform === 'ANDROID') {
    if (category === 'Network / Connectivity') return 'API';
    if (category === 'Authentication / Permission') return 'Authentication';
    if (category === 'Database / Storage') return 'Database';
    return 'Frontend';
  }
  switch (category) {
    case 'Browser Console / Runtime':
      return 'Frontend';
    case 'Database / Storage':
      return 'Database';
    case 'Authentication / Permission':
      return 'Authentication';
    case 'HTTP / Server Error':
    case 'Network / Connectivity':
      return 'API';
    case 'Memory / OOM':
    case 'Configuration / Build':
      return 'Server';
    default:
      return 'Backend';
  }
}

function highestSeverity(errors: ParsedDiagnosticError[]): Severity {
  const rank: Record<Severity, number> = {
    CRITICAL: 5,
    HIGH: 4,
    MEDIUM: 3,
    LOW: 2,
    INFORMATIONAL: 1,
  };
  let best: Severity = 'INFORMATIONAL';
  for (const e of errors) {
    if (rank[e.severity] > rank[best]) best = e.severity;
  }
  return best;
}

const DebuggerRcaSchema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    primaryRootCause: { type: Type.STRING },
    severity: { type: Type.STRING },
    confidenceScore: { type: Type.NUMBER },
    affectedComponent: { type: Type.STRING },
    evidenceLines: { type: Type.ARRAY, items: { type: Type.STRING } },
    likelyFailureChain: { type: Type.ARRAY, items: { type: Type.STRING } },
    stepByStepFix: { type: Type.ARRAY, items: { type: Type.STRING } },
    codeOrConfigRecommendation: { type: Type.STRING },
    verificationChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'summary',
    'primaryRootCause',
    'severity',
    'confidenceScore',
    'affectedComponent',
    'evidenceLines',
    'likelyFailureChain',
    'stepByStepFix',
    'codeOrConfigRecommendation',
    'verificationChecklist',
  ],
};

function buildDeterministicFallbackRca(params: {
  platform: 'WEB' | 'ANDROID';
  targetLabel: string;
  errors: ParsedDiagnosticError[];
  redactionCount: number;
  redactedCategories: string[];
  websiteReport?: WebsiteInvestigationReport | null;
  geminiNote?: string;
}): DebuggerRootCauseAnalysis {
  const now = new Date().toISOString();
  const top = params.errors[0];
  const privacyAndScopeNote =
    params.redactionCount > 0
      ? `${params.redactionCount} sensitive field(s) (${params.redactedCategories.join(', ')}) were redacted before analysis.${
          params.websiteReport
            ? ' Website URL check inspected public DNS, TLS, HTTP headers, and availability only (no private server files or source code accessed).'
            : ''
        }`
      : params.websiteReport
        ? 'Website URL check inspected public DNS, TLS, HTTP response, redirects, and availability only (no private server logs or source code accessed without uploads).'
        : 'All diagnostic files were scanned and sanitized locally before analysis.';

  if (!top) {
    return {
      summary:
        params.websiteReport && params.websiteReport.overallStatus !== 'Healthy'
          ? `Website probe reported ${params.websiteReport.overallStatus} (HTTP ${params.websiteReport.http.statusCode ?? 'N/A'}), and no critical log exceptions were detected in uploaded text.`
          : `No critical error signatures or crash traces were detected in the uploaded ${params.platform.toLowerCase()} diagnostics.`,
      primaryRootCause:
        params.websiteReport && params.websiteReport.overallStatus !== 'Healthy'
          ? params.websiteReport.rootCauseReport.mostLikelyRootCause
          : 'Uploaded files did not contain recognizable FATAL exceptions, HTTP 5xx failures, ANR traces, or unhandled stack traces.',
      severity:
        params.websiteReport && params.websiteReport.overallStatus !== 'Healthy'
          ? 'HIGH'
          : 'INFORMATIONAL',
      confidenceScore: params.websiteReport ? 72 : 55,
      affectedComponent: params.targetLabel,
      evidenceLines: params.websiteReport
        ? [
            `HTTP Status: ${params.websiteReport.http.statusCode ?? 'Unreachable'}`,
            `Response Time: ${params.websiteReport.http.responseTimeMs ?? 'N/A'}ms`,
          ]
        : ['Zero fatal exception or HTTP 5xx signatures matched.'],
      likelyFailureChain: [
        'Diagnostic payload parsed completely',
        'No high-severity exception lines were found in the supplied time window',
      ],
      stepByStepFix: [
        params.platform === 'ANDROID'
          ? 'Reproduce the crash immediately before capturing a fresh Android Bug Report so Logcat ring buffers retain the FATAL EXCEPTION.'
          : 'Ensure error-level server logs or browser console stack traces from the exact failure timestamp are included in the upload.',
      ],
      codeOrConfigRecommendation:
        params.platform === 'ANDROID'
          ? '// Capture focused app crash output via adb if developing locally:\nadb logcat -d *:E > android-errors.log'
          : '// Enable structured JSON error logging with stack traces in your server logger\nlogger.error({ err, requestId }, "Unhandled request failure");',
      verificationChecklist: [
        'Confirm log verbosity captures ERROR/FATAL events.',
        'Re-upload diagnostic logs captured immediately after reproducing the issue.',
      ],
      privacyAndScopeNote,
      modelUsed: params.geminiNote ? `deterministic (${params.geminiNote})` : 'deterministic-parser',
      analyzedAt: now,
    };
  }

  const evidenceLines = params.errors
    .slice(0, 4)
    .map((e) => `${e.exceptionType} (${e.sourceFile}${e.lineNumber ? `:${e.lineNumber}` : ''}): ${e.message.slice(0, 140)}`);

  const stepByStepFix =
    params.platform === 'ANDROID'
      ? [
          `Inspect the top ${top.category} (${top.exceptionType}) in ${top.packageName ?? params.targetLabel}.`,
          top.category === 'ANR (Application Not Responding)'
            ? 'Move blocking disk, database, or synchronous network work off the Android Main Thread using Dispatchers.IO / background executors.'
            : top.category === 'Memory / OOM'
              ? 'Reduce bitmap/cache allocation pressure and inspect retained Activity/Fragment references with LeakCanary.'
              : 'Add defensive nullability/lifecycle guards at the top application frame in the captured stack trace.',
          'Validate the fix on a matching Android OS version and device profile before releasing an update to Google Play.',
        ]
      : [
          `Isolate the ${top.category} (${top.exceptionType}) occurring ${top.occurrences} time(s) in ${top.sourceFile}.`,
          top.category === 'Database / Storage'
            ? 'Verify database connectivity, pool saturation limits, and ensure every client connection is released in a finally block.'
            : top.category === 'Browser Console / Runtime'
              ? 'Guard undefined object property reads, verify API response schemas, and confirm asset chunks load cleanly after deployment.'
              : 'Check upstream dependency timeouts, error handling middleware, and recent deployment configuration changes.',
          'Deploy the fix to staging and confirm zero repeat occurrences in SENTINEL Live Monitoring.',
        ];

  return {
    summary: `Identified ${params.errors.length} distinct ${params.platform === 'ANDROID' ? 'Android' : 'Web'} diagnostic error signature(s), led by ${top.exceptionType} (${top.category}).`,
    primaryRootCause: `${top.exceptionType} in ${top.packageName ?? top.processName ?? top.sourceFile}: ${top.message.slice(0, 260)}`,
    severity: highestSeverity(params.errors),
    confidenceScore: top.stackTrace ? 84 : 72,
    affectedComponent: top.packageName ?? top.processName ?? params.targetLabel,
    evidenceLines,
    likelyFailureChain: [
      `Trigger observed in ${top.sourceFile}${top.lineNumber ? ` line ${top.lineNumber}` : ''}`,
      `${top.category} (${top.exceptionType}) raised across ${top.occurrences} occurrence(s)`,
      params.errors.length > 1
        ? `Cascading/secondary issues detected (${params.errors.slice(1, 3).map((e) => e.exceptionType).join(', ')})`
        : 'Application request or user session interrupted by unhandled failure',
    ],
    stepByStepFix,
    codeOrConfigRecommendation:
      top.stackTrace
        ? `// Primary failure trace captured:\n${top.stackTrace.split('\n').slice(0, 6).join('\n')}`
        : `// Review error condition in ${top.sourceFile}:\n// ${top.message.slice(0, 200)}`,
    verificationChecklist: [
      'Confirm the exact exception signature no longer reproduces under test conditions.',
      'Monitor SENTINEL Dashboard and Real-Time Error Predictions after applying the fix.',
    ],
    privacyAndScopeNote,
    modelUsed: params.geminiNote ? `deterministic (${params.geminiNote})` : 'deterministic-parser',
    analyzedAt: now,
  };
}

async function synthesizeDebuggerRcaWithGemini(params: {
  platform: 'WEB' | 'ANDROID';
  targetLabel: string;
  errors: ParsedDiagnosticError[];
  redactedExcerpts: string[];
  redactionCount: number;
  redactedCategories: string[];
  androidContext?: string;
  websiteReport?: WebsiteInvestigationReport | null;
}): Promise<DebuggerRootCauseAnalysis> {
  if (!isGeminiConfigured() || (params.errors.length === 0 && !params.websiteReport)) {
    return buildDeterministicFallbackRca({
      ...params,
      geminiNote: !isGeminiConfigured() ? 'Gemini API key not configured' : undefined,
    });
  }

  const sanitizedErrors = params.errors.slice(0, 8).map((e) => ({
    title: e.title,
    category: e.category,
    severity: e.severity,
    exceptionType: e.exceptionType,
    message: sanitizeLogForLLM(e.message, 400),
    packageOrProcess: e.packageName ?? e.processName ?? null,
    sourceFile: e.sourceFile,
    occurrences: e.occurrences,
    stackTrace: e.stackTrace ? sanitizeLogForLLM(e.stackTrace, 1100) : null,
  }));

  const prompt = [
    `Analyze the following sanitized ${params.platform} application diagnostic evidence for "${params.targetLabel}".`,
    params.androidContext ? `Android context:\n${params.androidContext}` : '',
    params.websiteReport
      ? `Public Website URL Probe:\nURL: ${params.websiteReport.finalUrl}\nOverall Status: ${params.websiteReport.overallStatus}\nHTTP: ${params.websiteReport.http.statusCode ?? 'N/A'} (${params.websiteReport.http.responseTimeMs ?? 'N/A'}ms)\nTLS Status: ${params.websiteReport.tls.status}\nDNS Status: ${params.websiteReport.dns.status}`
      : '',
    `Parsed Errors (${params.errors.length} unique signatures):\n${JSON.stringify(sanitizedErrors, null, 2)}`,
    params.redactedExcerpts.length > 0
      ? `Sanitized Diagnostic Excerpts:\n${sanitizeLogForLLM(params.redactedExcerpts.slice(0, 4).join('\n---\n'), 2600)}`
      : '',
    'Return strictly evidence-based root cause analysis, likely failure chain, step-by-step fix, concrete code/configuration recommendation, and verification checklist. Never claim access to private source code or servers that were not uploaded.',
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    const deadlinePromise = new Promise<never>((_resolve, reject) => {
      deadlineTimer = setTimeout(() => {
        reject(new Error('Debugger AI synthesis exceeded interactive 14s deadline'));
      }, 14_000);
    });

    const res = await Promise.race([
      callGeminiStructuredJSON<{
        summary: string;
        primaryRootCause: string;
        severity: string;
        confidenceScore: number;
        affectedComponent: string;
        evidenceLines: string[];
        likelyFailureChain: string[];
        stepByStepFix: string[];
        codeOrConfigRecommendation: string;
        verificationChecklist: string[];
      }>({
        systemInstruction:
          params.platform === 'ANDROID'
            ? 'You are a senior Android reliability and Play Store crash debugging engineer inside SENTINEL. Analyze Logcat, FATAL EXCEPTION stack traces, ANRs, OOMs, and native tombstones accurately without fabricating missing data.'
            : 'You are a senior full-stack web debugging and SRE engineer inside SENTINEL. Analyze server logs, browser console errors, stack traces, and HTTP diagnostics accurately without fabricating private source code.',
        prompt,
        responseSchema: DebuggerRcaSchema,
        timeoutMs: 12_000,
        label: `app-debugger-${params.platform.toLowerCase()}`,
      }),
      deadlinePromise,
    ]).finally(() => {
      if (deadlineTimer) clearTimeout(deadlineTimer);
    });

    const d = res.data;
    const validSev = (['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'] as const).includes(
      d.severity?.toUpperCase() as Severity
    )
      ? (d.severity.toUpperCase() as Severity)
      : highestSeverity(params.errors);

    const privacyAndScopeNote =
      params.redactionCount > 0
        ? `${params.redactionCount} sensitive field(s) (${params.redactedCategories.join(', ')}) were automatically redacted before Gemini analysis.${
            params.websiteReport
              ? ' Website URL check inspected public DNS, TLS, HTTP headers, and availability only.'
              : ''
          }`
        : params.websiteReport
          ? 'Website URL check inspected public DNS, TLS, HTTP headers, and availability only (no private server logs or source code accessed without uploads).'
          : 'Uploaded diagnostics were sanitized locally prior to Gemini analysis.';

    return {
      summary: d.summary || 'AI root cause analysis completed.',
      primaryRootCause: d.primaryRootCause || 'See evidence lines for primary failure cause.',
      severity: validSev,
      confidenceScore: Math.max(10, Math.min(99, Math.round(Number(d.confidenceScore) || 82))),
      affectedComponent: d.affectedComponent || params.targetLabel,
      evidenceLines: Array.isArray(d.evidenceLines) ? d.evidenceLines.slice(0, 6) : [],
      likelyFailureChain: Array.isArray(d.likelyFailureChain) ? d.likelyFailureChain.slice(0, 6) : [],
      stepByStepFix: Array.isArray(d.stepByStepFix) ? d.stepByStepFix.slice(0, 7) : [],
      codeOrConfigRecommendation: d.codeOrConfigRecommendation || '',
      verificationChecklist: Array.isArray(d.verificationChecklist)
        ? d.verificationChecklist.slice(0, 6)
        : [],
      privacyAndScopeNote,
      modelUsed: res.modelUsed,
      analyzedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.warn(
      `[Sentinel:AppDebugger] Gemini synthesis fallback for ${params.platform}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return buildDeterministicFallbackRca({
      ...params,
      geminiNote: 'deterministic fallback',
    });
  }
}

/**
 * Syncs the top detected debugger errors into SENTINEL's live Incident list,
 * Error Logs table, and SQLite Operational Memory so every module stays connected in real time.
 */
async function syncDebuggerErrorsToSentinel(params: {
  mode: OperatingMode;
  platform: 'WEB' | 'ANDROID';
  targetLabel: string;
  errors: ParsedDiagnosticError[];
  rca: DebuggerRootCauseAnalysis;
  projectId: string;
  androidVersion?: string | null;
  deviceModel?: string | null;
}): Promise<{ linkedIncidentIds: string[]; learningRecommendation: AdaptiveRecommendation | null }> {
  const state = sentinelStore.getState();
  const linkedIncidentIds: string[] = [];
  const now = new Date().toISOString();

  const topErrors = params.errors.slice(0, 3);
  for (const err of topErrors) {
    const service = mapErrorCategoryToComponent(params.platform, err.category);
    const fingerprint = computeFingerprint(
      `${params.platform}:${err.exceptionType}`,
      service,
      `${err.packageName ?? params.targetLabel}:${err.message}`
    );

    const existing = state.incidents.find(
      (i) => i.mode === params.mode && i.fingerprint === fingerprint && i.status !== 'VERIFIED'
    );

    let incident: Incident;
    if (existing) {
      existing.occurrenceCount += err.occurrences;
      existing.lastSeenAt = now;
      existing.updatedAt = now;
      if (!existing.stackTrace && err.stackTrace) existing.stackTrace = err.stackTrace;
      incident = existing;
    } else {
      const incId = `INC-${params.platform === 'ANDROID' ? 'AND' : 'WEB'}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;
      incident = {
        id: incId,
        mode: params.mode,
        fingerprint,
        title: `[${params.platform === 'ANDROID' ? 'Android' : 'Web'}] ${err.title}`.slice(0, 140),
        errorType: err.exceptionType,
        errorMessage: err.message,
        service,
        severity: err.severity,
        status: 'ROOT_CAUSE_IDENTIFIED',
        occurrenceCount: err.occurrences,
        firstSeenAt: err.timestamp && !Number.isNaN(Date.parse(err.timestamp)) ? err.timestamp : now,
        lastSeenAt: now,
        logIds: [],
        stackTrace: err.stackTrace,
        requestIds: [],
        rca: {
          incidentId: incId,
          errorSummary: params.rca.summary,
          severity: params.rca.severity,
          affectedService: service,
          affectedFiles: [err.sourceFile],
          primaryRootCause: params.rca.primaryRootCause,
          suggestedSolution: params.rca.stepByStepFix.join(' '),
          confirmedEvidence: params.rca.evidenceLines,
          hypotheses: params.rca.likelyFailureChain,
          relevantTimestamps: [now],
          alternativeHypotheses: [],
          confidenceScore: params.rca.confidenceScore,
          missingInformation: [],
          recommendedNextStep:
            params.rca.stepByStepFix[0] ?? 'Inspect stack trace and apply fix in HAWKEYE.',
          analyzedAt: params.rca.analyzedAt,
          modelUsed: params.rca.modelUsed,
        },
        debugging: null,
        repairId: null,
        similarHistoricalFixes: [],
        agentRuns: [
          {
            runId: `run_${crypto.randomBytes(4).toString('hex')}`,
            jobId: `dbg_${crypto.randomBytes(3).toString('hex')}`,
            incidentId: incId,
            agent: 'ERROR_DETECTION_AGENT',
            responsibility: `${params.platform} Application Debugger extraction & root cause triage`,
            status: 'COMPLETED',
            startedAt: now,
            completedAt: now,
            durationMs: 120,
            inputSummary: `${params.targetLabel} (${err.sourceFile})`,
            outputSummary: params.rca.primaryRootCause.slice(0, 180),
            error: null,
            retryCount: 0,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      state.incidents.unshift(incident);
      publishStreamEvent('incident_created', params.mode, {
        incidentId: incident.id,
        title: incident.title,
        severity: incident.severity,
        service: incident.service,
        source: `application-debugger-${params.platform.toLowerCase()}`,
      });
    }

    const logId = `log_${crypto.randomBytes(5).toString('hex')}`;
    const logRecord: NormalizedLog = {
      id: logId,
      mode: params.mode,
      timestamp: now,
      level: err.severity,
      errorType: err.exceptionType,
      service,
      source: params.platform === 'ANDROID' ? 'android-debugger' : 'web-debugger',
      message: `[${params.targetLabel}] ${err.message}`,
      rawRedacted: err.stackTrace ?? err.message,
      redactionCount: 0,
      requestId: null,
      httpStatus: err.exceptionType.startsWith('HTTP_')
        ? Number(err.exceptionType.replace('HTTP_', '')) || null
        : null,
      stackTrace: err.stackTrace,
      fingerprint,
      incidentId: incident.id,
      duplicateCount: err.occurrences,
      metadata: {
        platform: params.platform,
        sourceFile: err.sourceFile,
        packageName: err.packageName,
      },
    };
    state.logs.unshift(logRecord);
    if (!incident.logIds.includes(logId)) {
      incident.logIds.unshift(logId);
    }
    linkedIncidentIds.push(incident.id);

    // Persist immediately into SQLite Operational Memory
    try {
      learningAgent.recordIncidentInMemory({
        incidentId: incident.id,
        mode: params.mode,
        projectId: params.projectId,
        incidentTimestamp: incident.firstSeenAt,
        serviceIdentifier: err.packageName ?? params.targetLabel,
        incidentType: err.exceptionType,
        errorCategory: err.category,
        errorSeverity: err.severity,
        errorLogs: err.message,
        stackTrace: err.stackTrace,
        identifiedRootCause: params.rca.primaryRootCause,
        rootCauseConfidence: params.rca.confidenceScore,
        recommendedRecovery: params.rca.stepByStepFix[0] ?? null,
        softwareVersion: params.androidVersion ? `Android ${params.androidVersion}` : null,
        infrastructureContext:
          params.platform === 'ANDROID'
            ? `Android Device: ${params.deviceModel ?? 'Unknown'}`
            : `Web Diagnostic (${err.sourceFile})`,
      });
    } catch {
      // Non-fatal if SQLite write encounters duplicate or lock
    }
  }

  sentinelStore.save();

  // Query Learning Agent historical similarity for the primary linked incident
  let learningRecommendation: AdaptiveRecommendation | null = null;
  if (linkedIncidentIds.length > 0 && learningAgent.isEnabled()) {
    try {
      learningRecommendation = await learningAgent.analyzeIncidentForHawkeye({
        incidentId: linkedIncidentIds[0],
        mode: params.mode,
        projectId: params.projectId,
        useModelRefinement: false,
      });
      const primaryInc = state.incidents.find((i) => i.id === linkedIncidentIds[0]);
      if (primaryInc) {
        primaryInc.learningRecommendation = learningRecommendation;
        sentinelStore.save();
      }
    } catch {
      // Learning recommendation optional
    }
  }

  return { linkedIncidentIds, learningRecommendation };
}

export function getRealTimePredictionsSnapshot(
  mode: OperatingMode,
  projectId = 'default'
): RealTimePredictionSnapshot {
  const state = sentinelStore.getState();
  const db = learningAgent.getDb();
  const memoryRecords = db.listIncidentMemory(mode, projectId, 150);
  const effectivenessRecords = db.getRecoveryEffectiveness(mode, projectId);

  return computeRealTimeErrorPredictions({
    mode,
    incidents: state.incidents,
    logs: state.logs,
    memoryRecords,
    effectivenessRecords,
    debuggerSessions: state.debuggerSessions,
    websiteScans: state.websiteScans,
  });
}

export function listDebuggerSessions(mode: OperatingMode): DebuggerSessionRecord[] {
  return sentinelStore.getState().debuggerSessions.filter((s) => s.mode === mode);
}

export function getDebuggerSessionById(id: string): DebuggerSessionRecord | null {
  return sentinelStore.getState().debuggerSessions.find((s) => s.id === id) ?? null;
}

export function deleteDebuggerSessionById(id: string): boolean {
  const state = sentinelStore.getState();
  const idx = state.debuggerSessions.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  state.debuggerSessions.splice(idx, 1);
  sentinelStore.save();
  return true;
}

export async function runWebApplicationDebugAnalysis(params: {
  mode: OperatingMode;
  actor: string;
  projectId?: string;
  websiteUrl?: string;
  files: UploadedDiagnosticFileInput[];
  pastedLogs?: string;
}): Promise<{
  session: DebuggerSessionRecord;
  predictions: RealTimePredictionSnapshot;
}> {
  const sessionId = `dbg_web_${crypto.randomBytes(5).toString('hex')}`;
  const projectId = params.projectId ?? 'default';
  const targetLabel =
    params.websiteUrl?.trim() ||
    params.files[0]?.name ||
    'Pasted Web Application Logs';

  publishStreamEvent('debugger_analysis_started', params.mode, {
    sessionId,
    platform: 'WEB',
    targetLabel,
  });

  let websiteReport: WebsiteInvestigationReport | null = null;
  if (params.websiteUrl && params.websiteUrl.trim().length > 0) {
    publishStreamEvent('debugger_analysis_progress', params.mode, {
      sessionId,
      platform: 'WEB',
      step: 'Inspecting public website URL (DNS, TLS, HTTP, redirects)',
    });
    try {
      websiteReport = await runWebsiteUrlInvestigation({
        url: params.websiteUrl.trim(),
        mode: params.mode,
        actor: params.actor,
      });
    } catch (err) {
      console.warn(
        `[Sentinel:AppDebugger] Website URL check warning: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  publishStreamEvent('debugger_analysis_progress', params.mode, {
    sessionId,
    platform: 'WEB',
    step: 'Parsing uploaded logs, stack traces, and redacting sensitive fields',
  });

  const parsed = parseWebDiagnostics(params.files, params.pastedLogs);

  publishStreamEvent('debugger_analysis_progress', params.mode, {
    sessionId,
    platform: 'WEB',
    step: 'Running AI root cause analysis and syncing with Operational Memory',
  });

  const rca = await synthesizeDebuggerRcaWithGemini({
    platform: 'WEB',
    targetLabel,
    errors: parsed.errors,
    redactedExcerpts: parsed.redactedExcerpts,
    redactionCount: parsed.summary.redactionCount,
    redactedCategories: parsed.summary.redactedCategories,
    websiteReport,
  });

  const { linkedIncidentIds, learningRecommendation } = await syncDebuggerErrorsToSentinel({
    mode: params.mode,
    platform: 'WEB',
    targetLabel,
    errors: parsed.errors,
    rca,
    projectId,
  });

  if (websiteReport?.incidentId && !linkedIncidentIds.includes(websiteReport.incidentId)) {
    linkedIncidentIds.push(websiteReport.incidentId);
  }

  const now = new Date().toISOString();
  const session: DebuggerSessionRecord = {
    id: sessionId,
    mode: params.mode,
    platform: 'WEB',
    createdAt: now,
    updatedAt: now,
    status: parsed.errors.length > 0 || websiteReport ? 'COMPLETED' : 'NO_ERRORS_FOUND',
    targetLabel,
    websiteUrl: params.websiteUrl?.trim() || null,
    websiteReport,
    androidMetadata: null,
    files: parsed.files,
    androidSummary: null,
    webSummary: parsed.summary,
    errors: parsed.errors,
    rca,
    linkedIncidentIds,
    learningRecommendation,
    redactionCount: parsed.summary.redactionCount,
    redactedCategories: parsed.summary.redactedCategories,
  };

  sentinelStore.getState().debuggerSessions.unshift(session);
  sentinelStore.addAudit({
    actor: params.actor,
    role: 'engineer',
    action: 'WEB_APPLICATION_DEBUG_ANALYSIS',
    targetId: session.id,
    mode: params.mode,
    status: 'SUCCESS',
    details: `Analyzed ${parsed.files.length} web diagnostic file(s); detected ${parsed.errors.length} error signature(s), ${parsed.summary.redactionCount} redaction(s).`,
  });

  const predictions = getRealTimePredictionsSnapshot(params.mode, projectId);
  publishStreamEvent('debugger_analysis_completed', params.mode, {
    sessionId: session.id,
    platform: 'WEB',
    targetLabel: session.targetLabel,
    errorsDetected: session.errors.length,
    linkedIncidentIds,
  });
  publishStreamEvent('error_prediction_updated', params.mode, {
    overallRiskLevel: predictions.overallRiskLevel,
    riskScore: predictions.riskScore,
    predictionsCount: predictions.predictions.length,
  });

  return { session, predictions };
}

export async function runAndroidApplicationDebugAnalysis(params: {
  mode: OperatingMode;
  actor: string;
  projectId?: string;
  metadata?: AndroidAppMetadata | null;
  files: UploadedDiagnosticFileInput[];
}): Promise<{
  session: DebuggerSessionRecord;
  predictions: RealTimePredictionSnapshot;
}> {
  const sessionId = `dbg_and_${crypto.randomBytes(5).toString('hex')}`;
  const projectId = params.projectId ?? 'default';

  publishStreamEvent('debugger_analysis_started', params.mode, {
    sessionId,
    platform: 'ANDROID',
    targetLabel:
      params.metadata?.appName ||
      params.metadata?.packageName ||
      params.files[0]?.name ||
      'Android Bug Report',
  });

  publishStreamEvent('debugger_analysis_progress', params.mode, {
    sessionId,
    platform: 'ANDROID',
    step: 'Inspecting Android bug report, extracting Logcat/ANR/crash traces, and protecting PII',
  });

  const parsed = parseAndroidDiagnostics(params.files, params.metadata);
  const resolvedPkg =
    params.metadata?.packageName?.trim() ||
    parsed.summary.detectedPackages[0] ||
    params.metadata?.appName?.trim() ||
    params.files[0]?.name ||
    'Android Application';
  const targetLabel = parsed.summary.deviceModel
    ? `${resolvedPkg} (${parsed.summary.deviceModel})`
    : resolvedPkg;

  publishStreamEvent('debugger_analysis_progress', params.mode, {
    sessionId,
    platform: 'ANDROID',
    step: 'Running Android AI crash & ANR root cause analysis and updating predictions',
  });

  const androidContext = [
    `App Name: ${params.metadata?.appName || 'Not provided'}`,
    `Package Name: ${params.metadata?.packageName || parsed.summary.detectedPackages.join(', ') || 'Auto-detected from logs'}`,
    `Device Model: ${parsed.summary.deviceModel || params.metadata?.deviceModel || 'Not detected'}`,
    `Android Version: ${parsed.summary.androidVersion || params.metadata?.androidVersion || 'Not detected'} (SDK ${parsed.summary.sdkLevel || 'N/A'})`,
    `Approx Error Time: ${params.metadata?.approxErrorTime || 'Not provided'}`,
    `User Issue Description: ${params.metadata?.issueDescription || 'Not provided'}`,
    `Detected Counts: Fatal Crashes=${parsed.summary.fatalCrashCount}, ANRs=${parsed.summary.anrCount}, OOMs=${parsed.summary.oomCount}, Native Crashes=${parsed.summary.nativeCrashCount}`,
  ].join('\n');

  const rca = await synthesizeDebuggerRcaWithGemini({
    platform: 'ANDROID',
    targetLabel,
    errors: parsed.errors,
    redactedExcerpts: parsed.redactedExcerpts,
    redactionCount: parsed.summary.redactionCount,
    redactedCategories: parsed.summary.redactedCategories,
    androidContext,
  });

  const { linkedIncidentIds, learningRecommendation } = await syncDebuggerErrorsToSentinel({
    mode: params.mode,
    platform: 'ANDROID',
    targetLabel: resolvedPkg,
    errors: parsed.errors,
    rca,
    projectId,
    androidVersion: parsed.summary.androidVersion,
    deviceModel: parsed.summary.deviceModel,
  });

  const now = new Date().toISOString();
  const session: DebuggerSessionRecord = {
    id: sessionId,
    mode: params.mode,
    platform: 'ANDROID',
    createdAt: now,
    updatedAt: now,
    status: parsed.errors.length > 0 ? 'COMPLETED' : 'NO_ERRORS_FOUND',
    targetLabel,
    websiteUrl: null,
    websiteReport: null,
    androidMetadata: params.metadata ?? null,
    files: parsed.files,
    androidSummary: parsed.summary,
    webSummary: null,
    errors: parsed.errors,
    rca,
    linkedIncidentIds,
    learningRecommendation,
    redactionCount: parsed.summary.redactionCount,
    redactedCategories: parsed.summary.redactedCategories,
  };

  sentinelStore.getState().debuggerSessions.unshift(session);
  sentinelStore.addAudit({
    actor: params.actor,
    role: 'engineer',
    action: 'ANDROID_BUG_REPORT_ANALYSIS',
    targetId: session.id,
    mode: params.mode,
    status: 'SUCCESS',
    details: `Analyzed ${parsed.files.length} Android diagnostic file(s); crashes=${parsed.summary.fatalCrashCount}, ANRs=${parsed.summary.anrCount}, OOMs=${parsed.summary.oomCount}, redactions=${parsed.summary.redactionCount}.`,
  });

  const predictions = getRealTimePredictionsSnapshot(params.mode, projectId);
  publishStreamEvent('debugger_analysis_completed', params.mode, {
    sessionId: session.id,
    platform: 'ANDROID',
    targetLabel: session.targetLabel,
    errorsDetected: session.errors.length,
    linkedIncidentIds,
  });
  publishStreamEvent('error_prediction_updated', params.mode, {
    overallRiskLevel: predictions.overallRiskLevel,
    riskScore: predictions.riskScore,
    predictionsCount: predictions.predictions.length,
  });

  return { session, predictions };
}
