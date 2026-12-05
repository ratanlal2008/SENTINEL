import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { IntegrationProvider, OperatingMode, RepairMode } from './src/shared/types.ts';
import {
  buildDiagnosticStages,
  computeDashboardCharts,
  computeDashboardMetrics,
} from './src/server/core/metricsEngine.ts';
import {
  applyRepairAction,
  approveRepairAction,
  createRepairBranchAction,
  ingestLogsWorkflow,
  rollbackRepairAction,
  runDebuggingAgent,
  runRootCauseAnalysisAgent,
  runSandboxTestsAction,
} from './src/server/agents/orchestrator.ts';
import {
  configureIntegration,
  disconnectIntegration,
  testIntegrationConnection,
} from './src/server/integrations/connectors.ts';
import {
  isGeminiConfigured,
  SENTINEL_GEMINI_MODEL,
  SENTINEL_TRANSCRIBE_MODEL,
  SENTINEL_TTS_MODEL,
  synthesizeSpeechWithGemini,
  testGeminiHealth,
  transcribeAudioWithGemini,
} from './src/server/geminiClient.ts';
import {
  getActiveSSEClientCount,
  publishStreamEvent,
  sentinelStore,
  subscribeSSE,
} from './src/server/store/sentinelStore.ts';
import { chatStore } from './src/server/store/chatStore.ts';
import { streamSentinelAssistantTurn } from './src/server/agents/chatOrchestrator.ts';
import {
  compareWebsiteScans,
  deleteAuthorizedWebsite,
  executeAuthorizedWebsiteRollback,
  registerAuthorizedWebsite,
  runWebsiteUrlInvestigation,
  setAuthorizedWebsiteMonitoring,
  updateAuthorizedWebsite,
  verifyAuthorizedWebsiteOwnership,
} from './src/server/agents/websiteInvestigationOrchestrator.ts';
import {
  cancelHawkeyeExecution,
  getHawkeyeStatus,
  isHawkeyeEnabled,
  runHawkeyeIncidentWorkflow,
  setHawkeyeEnabled,
  updateHawkeyeConfig,
} from './src/server/agents/hawkeyeOrchestrator.ts';
import {
  detectLanguageFromText,
  isValidLanguageCode,
  LANGUAGE_LIST,
  prepareTextForSpeech,
  SUPPORTED_LANGUAGES,
} from './src/server/core/assistantLanguage.ts';
import { learningAgent } from './src/server/agents/learningAgent.ts';
import {
  deleteDebuggerSessionById,
  getDebuggerSessionById,
  getRealTimePredictionsSnapshot,
  listDebuggerSessions,
  runAndroidApplicationDebugAnalysis,
  runWebApplicationDebugAnalysis,
} from './src/server/agents/applicationDebuggerOrchestrator.ts';
import { sanitizeProjectId } from './src/server/store/operationalMemoryDb.ts';
import type { ResolvedLanguageCode, SupportedLanguageCode } from './src/shared/chatTypes.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Bootstrapped admin email for RBAC
const ADMIN_EMAIL = 'bluetech494@gmail.com';

interface AuthenticatedActor {
  actor: string;
  role: 'admin' | 'engineer' | 'viewer';
  authenticated: boolean;
}

/**
 * Resolves caller identity and RBAC role.
 * - Accepts SENTINEL_API_KEY Bearer token for server-to-server / external frontend callers.
 * - Accepts Firebase ID token (JWT payload inspected + email_verified checked) for web operators.
 * - In DEMO mode, allows interactive testing with explicit operator headers while keeping LIVE mode production deployments gated behind verified admin credentials.
 */
function resolveActor(req: Request, resourceMode?: OperatingMode): AuthenticatedActor {
  const authHeader = req.headers.authorization;
  const configuredApiKey = process.env.SENTINEL_API_KEY?.trim();

  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (configuredApiKey && token === configuredApiKey) {
      return { actor: 'api-key-admin', role: 'admin', authenticated: true };
    }
    // Decode Firebase JWT payload claims safely for actor attribution
    const parts = token.split('.');
    if (parts.length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
          email?: string;
          email_verified?: boolean;
          sub?: string;
          exp?: number;
        };
        const notExpired = !payload.exp || payload.exp * 1000 > Date.now();
        if (payload.sub && notExpired) {
          const email = payload.email ?? payload.sub;
          const isAdmin =
            payload.email_verified === true && email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
          return {
            actor: email,
            role: isAdmin ? 'admin' : 'engineer',
            authenticated: true,
          };
        }
      } catch {
        // Invalid JWT falls through
      }
    }
  }

  // Fallback for DEMO mode interactive sessions (never grants LIVE production admin)
  const mode = resourceMode ?? getModeParam(req);
  const requestedRole = String(req.headers['x-sentinel-role'] ?? 'engineer').toLowerCase();
  const actorHeader = String(req.headers['x-sentinel-actor'] ?? 'demo-operator').slice(0, 80);
  if (mode === 'DEMO') {
    const role: AuthenticatedActor['role'] =
      requestedRole === 'admin' ? 'admin' : requestedRole === 'viewer' ? 'viewer' : 'engineer';
    return { actor: actorHeader, role, authenticated: false };
  }

  return { actor: actorHeader || 'anonymous', role: 'viewer', authenticated: false };
}

function getModeParam(req: Request): OperatingMode {
  const raw = String(req.query.mode ?? req.body?.mode ?? sentinelStore.getState().settings.operatingMode).toUpperCase();
  return raw === 'LIVE' ? 'LIVE' : 'DEMO';
}

const IngestLogsSchema = z.object({
  content: z.string().min(1, 'Log content is required').max(250_000, 'Log payload exceeds 250KB limit'),
  format: z.enum(['auto', 'log', 'txt', 'json', 'jsonl', 'csv']).optional().default('auto'),
  source: z.string().max(120).optional().default('manual-ingest'),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const ApplyRepairSchema = z.object({
  target: z.enum(['SANDBOX', 'STAGING', 'PRODUCTION']).default('STAGING'),
  explicitConfirmation: z.boolean(),
});

const RollbackSchema = z.object({
  reason: z.string().min(3, 'Provide a brief rollback reason').max(500),
});

const IntegrationConfigureSchema = z.object({
  endpointUrl: z.string().max(500).optional(),
  projectOrRepo: z.string().max(200).optional(),
  secrets: z.record(z.string(), z.string().max(500)).optional(),
});

const SettingsPatchSchema = z.object({
  operatingMode: z.enum(['DEMO', 'LIVE']).optional(),
  defaultRepairMode: z
    .enum(['SUGGEST_ONLY', 'SANDBOX_AUTO_REPAIR', 'STAGING_REPAIR', 'PRODUCTION_DEPLOYMENT'])
    .optional(),
  retentionMaxLogs: z.number().int().min(100).max(10000).optional(),
  retentionMaxIncidents: z.number().int().min(50).max(2000).optional(),
  autoRollbackOnHealthFail: z.boolean().optional(),
  monitoringActive: z.boolean().optional(),
});

const VALID_PROVIDERS: IntegrationProvider[] = [
  'github',
  'sentry',
  'datadog',
  'new_relic',
  'gcp_logging',
  'aws_cloudwatch',
  'generic_rest',
  'custom_webhook',
  'google_safe_browsing',
  'virustotal',
];

const UrlScanSchema = z.object({
  url: z.string().min(4, 'Website URL is required').max(2048),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const AuthorizedOperationEnum = z.enum([
  'RESTART_SERVICE',
  'RESTART_CONTAINER',
  'ROLLBACK_DEPLOYMENT',
  'CLEAR_CACHE',
  'RESTORE_CONFIGURATION',
  'SCALE_INSTANCE',
  'TRIGGER_RECOVERY_WEBHOOK',
  'CREATE_GITHUB_FIX_BRANCH',
]);

const RegisterAuthorizedWebsiteSchema = z.object({
  url: z.string().min(4).max(2048),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
  verificationMethod: z.enum(['DNS_TXT', 'HTTP_WELL_KNOWN', 'INFRA_INTEGRATION']).default('HTTP_WELL_KNOWN'),
  targetInfrastructure: z.string().max(160).optional(),
  recoveryEndpointUrl: z.string().max(500).optional(),
  rollbackEndpointUrl: z.string().max(500).optional(),
  recoverySecret: z.string().max(500).optional(),
  autoRepairEnabled: z.boolean().optional().default(false),
  allowedOperations: z.array(AuthorizedOperationEnum).optional(),
  monitoringIntervalSec: z.number().int().min(30).max(3600).optional(),
});

const UpdateAuthorizedWebsiteSchema = z.object({
  autoRepairEnabled: z.boolean().optional(),
  allowedOperations: z.array(AuthorizedOperationEnum).optional(),
  targetInfrastructure: z.string().max(160).optional(),
  recoveryEndpointUrl: z.string().max(500).optional(),
  rollbackEndpointUrl: z.string().max(500).optional(),
  recoverySecret: z.string().max(500).optional(),
  monitoringIntervalSec: z.number().int().min(30).max(3600).optional(),
});

const WebsiteMonitoringToggleSchema = z.object({
  enabled: z.boolean(),
  intervalSec: z.number().int().min(30).max(3600).optional(),
});

const WebsiteRollbackSchema = z.object({
  scanId: z.string().max(64).optional(),
  reason: z.string().min(3).max(500),
});

const HawkeyeToggleSchema = z.object({
  enabled: z.boolean(),
  cancelActive: z.boolean().optional().default(true),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const HawkeyeConfigPatchSchema = z.object({
  enabled: z.boolean().optional(),
  autoInvestigateIncidents: z.boolean().optional(),
  autoRepairAuthorizedWebsites: z.boolean().optional(),
  allowedRepairOperations: z.array(AuthorizedOperationEnum).optional(),
  maxRepairAttempts: z.number().int().min(1).max(5).optional(),
  repairTimeoutSec: z.number().int().min(10).max(300).optional(),
  autoRollbackOnFailure: z.boolean().optional(),
  monitoringIntegration: z.string().max(140).optional(),
  deploymentIntegration: z.string().max(140).optional(),
  activityLoggingEnabled: z.boolean().optional(),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const HawkeyeRunSchema = z.object({
  incidentId: z.string().max(64).optional(),
  websiteUrl: z.string().max(2048).optional(),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const LearningToggleSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const LearningRetentionSchema = z.object({
  retentionMaxDays: z.number().int().min(1).max(3650),
  retentionMaxRecords: z.number().int().min(50).max(100000),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
});

const HealthIndicatorInputSchema = z
  .object({
    capturedAt: z.string().optional(),
    websiteAvailable: z.boolean().nullable().optional(),
    httpStatus: z.number().int().min(100).max(599).nullable().optional(),
    appHealthy: z.boolean().nullable().optional(),
    responseTimeMs: z.number().min(0).max(120000).nullable().optional(),
    errorFrequencyPerMin: z.number().min(0).max(100000).nullable().optional(),
    cpuUtilizationPct: z.number().min(0).max(100).nullable().optional(),
    memoryUtilizationPct: z.number().min(0).max(100).nullable().optional(),
    serviceAvailable: z.boolean().nullable().optional(),
    logErrorSummary: z.string().max(1000).nullable().optional(),
  })
  .nullable()
  .optional();

const LearningMemoryCreateSchema = z.object({
  incidentId: z.string().min(3).max(120).optional(),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
  incidentTimestamp: z.string().optional(),
  serviceIdentifier: z.string().min(1).max(200),
  incidentType: z.string().min(1).max(160),
  errorCategory: z.string().min(1).max(120),
  errorSeverity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL']),
  cpuUsage: z.number().min(0).max(100).nullable().optional(),
  memoryUsage: z.number().min(0).max(100).nullable().optional(),
  errorLogs: z.string().min(1).max(8000),
  stackTrace: z.string().max(6000).nullable().optional(),
  identifiedRootCause: z.string().max(2000).nullable().optional(),
  rootCauseConfidence: z.number().min(0).max(100).nullable().optional(),
  recommendedRecovery: z.string().max(2000).nullable().optional(),
  softwareVersion: z.string().max(120).nullable().optional(),
  infrastructureContext: z.string().max(500).nullable().optional(),
});

const LearningFeedbackSchema = z.object({
  incidentId: z.string().min(3).max(120),
  mode: z.enum(['DEMO', 'LIVE']).optional(),
  recoveryMethod: z.string().min(2).max(500),
  recommendedBy: z.string().max(120).optional().default('HAWKEYE_AGENT'),
  executedBy: z.string().max(120).optional().default('HAWKEYE_AGENT'),
  executionSucceeded: z.boolean(),
  durationSec: z.number().min(0).max(86400).nullable().optional(),
  preHealth: HealthIndicatorInputSchema,
  postHealth: HealthIndicatorInputSchema,
  sourceAgent: z.string().max(120).optional().default('RECOVERY_VERIFICATION_AGENT'),
  agentExecutionDetails: z.string().max(4000).nullable().optional(),
});

function getProjectIdParam(req: Request): string {
  const headerVal = req.headers['x-sentinel-project'];
  const queryVal = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  return sanitizeProjectId(
    (typeof headerVal === 'string' ? headerVal : undefined) ?? queryVal ?? 'default'
  );
}

async function createApp() {
  // Idempotently sync existing Sentinel operational records into SQLite Operational Memory
  try {
    learningAgent.syncExistingStoreToOperationalMemory();
  } catch (err) {
    console.warn('[Sentinel:Learning] Initial SQLite operational memory sync warning:', err);
  }

  const app = express();
  app.set('trust proxy', 1);

  // Strict CORS allowlist (never wildcard '*' on authenticated endpoints)
  const allowedOrigins = new Set(
    (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    allowedOrigins.add(process.env.APP_URL.trim());
  }

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true); // Same-origin or server-to-server
        if (allowedOrigins.has(origin) || origin.endsWith('.run.app')) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by Sentinel CORS policy`));
      },
      credentials: false,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Sentinel-Signature',
        'X-Sentinel-Role',
        'X-Sentinel-Actor',
        'X-Sentinel-Chat-Session',
        'X-Sentinel-Project',
      ],
    })
  );

  app.use('/api/debugger', express.json({ limit: '25mb' }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ type: ['text/plain', 'text/csv'], limit: '1mb' }));

  // API Rate Limiting
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded. Please wait before issuing more API requests.' },
  });
  app.use('/api', apiLimiter);

  // Request ID + structured backend request logging middleware
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const reqId = `req_${crypto.randomBytes(4).toString('hex')}`;
    const startMs = Date.now();
    res.setHeader('X-Sentinel-Request-Id', reqId);
    res.on('finish', () => {
      if (req.path === '/stream') return;
      const durationMs = Date.now() - startMs;
      const logLine = `[Sentinel:API] ${req.method} /api${req.path} -> ${res.statusCode} (${durationMs}ms) [${reqId}]`;
      if (res.statusCode >= 500) {
        console.error(logLine);
      } else if (res.statusCode >= 400) {
        console.warn(logLine);
      }
    });
    next();
  });

  // --- HEALTH & API INFO ---
  app.get('/api/health', async (req: Request, res: Response) => {
    const checkGemini = req.query.checkGemini === 'true';
    const geminiCheck = checkGemini ? await testGeminiHealth() : null;
    res.json({
      status: 'ok',
      service: 'Project Sentinel SRE Engine',
      model: SENTINEL_GEMINI_MODEL,
      geminiConfigured: isGeminiConfigured(),
      geminiCheck,
      operatingMode: sentinelStore.getState().settings.operatingMode,
      monitoringActive: sentinelStore.getState().settings.monitoringActive,
      sseClients: getActiveSSEClientCount(),
      timestamp: new Date().toISOString(),
    });
  });

  // --- REAL-TIME SSE STREAM ---
  app.get('/api/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, data: unknown) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('connected', {
      status: 'CONNECTED',
      mode: sentinelStore.getState().settings.operatingMode,
      monitoringActive: sentinelStore.getState().settings.monitoringActive,
      timestamp: new Date().toISOString(),
    });

    const unsubscribe = subscribeSSE((evt) => {
      sendEvent(evt.type, evt);
    });

    // Lightweight keep-alive comment every 25s (never fabricates fake events)
    const heartbeat = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });

  // --- DASHBOARD METRICS & CHARTS ---
  app.get('/api/dashboard', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const tfRaw = String(req.query.timeframe ?? 'day');
    const timeframe: 'hour' | 'day' | 'week' | 'month' =
      tfRaw === 'hour' || tfRaw === 'week' || tfRaw === 'month' ? tfRaw : 'day';
    const state = sentinelStore.getState();

    const metrics = computeDashboardMetrics(
      mode,
      state.logs,
      state.incidents,
      state.repairs,
      state.performanceSnapshots
    );
    const charts = computeDashboardCharts(
      mode,
      timeframe,
      state.logs,
      state.repairs,
      state.performanceSnapshots
    );

    res.json({
      metrics,
      charts,
      recentIncidents: state.incidents.filter((i) => i.mode === mode).slice(0, 6),
      monitoringActive: state.settings.monitoringActive,
      connectedSources: state.integrations.filter((i) => i.status === 'CONNECTED').length,
      totalSources: state.integrations.length,
    });
  });

  // --- LOG INGESTION & WEBHOOKS ---
  app.post('/api/logs/ingest', (req: Request, res: Response) => {
    const parsed = IngestLogsSchema.safeParse(
      typeof req.body === 'string' ? { content: req.body } : req.body
    );
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid log ingest payload', details: parsed.error.flatten() });
    }
    const actor = resolveActor(req);
    const mode = parsed.data.mode ?? sentinelStore.getState().settings.operatingMode;

    try {
      const result = ingestLogsWorkflow({
        content: parsed.data.content,
        format: parsed.data.format,
        source: parsed.data.source,
        mode,
        actor: actor.actor,
      });
      return res.status(201).json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse logs' });
    }
  });

  app.post('/api/webhooks/logs', (req: Request, res: Response) => {
    const webhookSecret = process.env.SENTINEL_WEBHOOK_SECRET?.trim();
    if (webhookSecret) {
      const provided = String(req.headers['x-sentinel-signature'] ?? '');
      if (provided !== webhookSecret) {
        return res.status(401).json({ error: 'Invalid X-Sentinel-Signature header.' });
      }
    }

    const mode = getModeParam(req);
    const rawContent =
      typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});

    try {
      const result = ingestLogsWorkflow({
        content: rawContent,
        format: typeof req.body === 'string' ? 'auto' : 'json',
        source: String(req.headers['x-sentinel-source'] ?? 'custom-webhook'),
        mode,
        actor: 'webhook-ingestor',
      });
      return res.status(201).json({
        received: true,
        ...result,
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid webhook payload' });
    }
  });

  app.get('/api/logs', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const severity = String(req.query.severity ?? 'ALL').toUpperCase();
    const service = String(req.query.service ?? 'ALL');
    const dateFrom = req.query.dateFrom ? new Date(String(req.query.dateFrom)).getTime() : null;
    const dateTo = req.query.dateTo ? new Date(String(req.query.dateTo)).getTime() : null;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 50)));

    const state = sentinelStore.getState();
    const filtered = state.logs.filter((log) => {
      if (log.mode !== mode) return false;
      if (severity !== 'ALL' && log.level !== severity) return false;
      if (service !== 'ALL' && log.service !== service) return false;
      if (search) {
        const hay = `${log.message} ${log.errorType} ${log.service} ${log.incidentId} ${log.requestId ?? ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      const ts = new Date(log.timestamp).getTime();
      if (dateFrom && !Number.isNaN(dateFrom) && ts < dateFrom) return false;
      if (dateTo && !Number.isNaN(dateTo) && ts > dateTo) return false;
      return true;
    });

    const total = filtered.length;
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    // Attach current incident status for table display
    const statusMap = new Map(state.incidents.map((i) => [i.id, i.status]));
    const enriched = items.map((log) => ({
      ...log,
      incidentStatus: statusMap.get(log.incidentId) ?? 'NEW',
    }));

    res.json({ items: enriched, total, page, pageSize });
  });

  // --- INCIDENTS & AI AGENT PIPELINE ---
  app.get('/api/incidents', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const status = String(req.query.status ?? 'ALL').toUpperCase();
    const severity = String(req.query.severity ?? 'ALL').toUpperCase();
    const service = String(req.query.service ?? 'ALL');
    const search = String(req.query.search ?? '').trim().toLowerCase();

    const state = sentinelStore.getState();
    const items = state.incidents.filter((inc) => {
      if (inc.mode !== mode) return false;
      if (status !== 'ALL' && inc.status !== status) return false;
      if (severity !== 'ALL' && inc.severity !== severity) return false;
      if (service !== 'ALL' && inc.service !== service) return false;
      if (search) {
        const hay = `${inc.id} ${inc.title} ${inc.errorType} ${inc.errorMessage} ${inc.service}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    res.json({ items, total: items.length });
  });

  app.get('/api/incidents/:id', (req: Request, res: Response) => {
    const state = sentinelStore.getState();
    const incident = state.incidents.find((i) => i.id === req.params.id);
    if (!incident) {
      return res.status(404).json({ error: `Incident ${req.params.id} not found.` });
    }
    const relatedLogs = state.logs.filter((l) => l.incidentId === incident.id);
    const repair = incident.repairId ? state.repairs.find((r) => r.id === incident.repairId) ?? null : null;
    const diagnosticStages = buildDiagnosticStages(incident, repair);

    return res.json({ incident, relatedLogs, repair, diagnosticStages });
  });

  const mapAgentErrorStatus = (msg: string): number => {
    if (msg.includes('currently disabled') || msg.includes('already running') || msg.includes('already executing')) return 409;
    if (msg.includes('not found')) return 404;
    if (msg.includes('GEMINI_API_KEY')) return 503;
    if (msg.includes('GEMINI_TIMEOUT') || msg.includes('timed out')) return 504;
    if (msg.includes('429') || msg.includes('rate limit') || msg.includes('quota')) return 429;
    if (msg.includes('empty structured response') || msg.includes('parse structured JSON')) return 502;
    return 500;
  };

  app.post('/api/incidents/:id/analyze', async (req: Request, res: Response) => {
    if (!isHawkeyeEnabled()) {
      return res.status(409).json({
        error: 'HAWKEYE is currently disabled. Enable HAWKEYE in the AI Agent Control Center to run Root Cause Analysis.',
      });
    }
    try {
      const result = await runRootCauseAnalysisAgent(String(req.params.id));
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Root cause analysis failed.';
      return res.status(mapAgentErrorStatus(msg)).json({ error: msg });
    }
  });

  app.post('/api/incidents/:id/generate-fix', async (req: Request, res: Response) => {
    if (!isHawkeyeEnabled()) {
      return res.status(409).json({
        error: 'HAWKEYE is currently disabled. Enable HAWKEYE in the AI Agent Control Center to run AI Debugging & Repair Planning.',
      });
    }
    try {
      const result = await runDebuggingAgent(String(req.params.id));
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI debugging fix generation failed.';
      return res.status(mapAgentErrorStatus(msg)).json({ error: msg });
    }
  });

  app.post('/api/incidents/:id/run-pipeline', async (req: Request, res: Response) => {
    const actor = resolveActor(req);
    try {
      const result = await runHawkeyeIncidentWorkflow({
        incidentId: String(req.params.id),
        actor: actor.actor,
        triggerSource: 'HAWKEYE_WORKSPACE',
      });
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HAWKEYE workflow execution failed.';
      return res.status(mapAgentErrorStatus(msg)).json({ error: msg });
    }
  });

  // --- AUTO REPAIR ENDPOINTS ---
  app.get('/api/fixes', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const items = sentinelStore.getState().repairs.filter((r) => r.mode === mode);
    res.json({ items, total: items.length });
  });

  app.post('/api/fixes/:id/branch', async (req: Request, res: Response) => {
    const targetRepair = sentinelStore.getState().repairs.find((r) => r.id === String(req.params.id));
    const actor = resolveActor(req, targetRepair?.mode);
    try {
      const result = await createRepairBranchAction(String(req.params.id), actor.actor);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create repair branch' });
    }
  });

  app.post('/api/fixes/:id/test', async (req: Request, res: Response) => {
    const targetRepair = sentinelStore.getState().repairs.find((r) => r.id === String(req.params.id));
    const actor = resolveActor(req, targetRepair?.mode);
    try {
      const result = await runSandboxTestsAction(String(req.params.id), actor.actor);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Sandbox testing failed' });
    }
  });

  app.post('/api/fixes/:id/approve', (req: Request, res: Response) => {
    const targetRepair = sentinelStore.getState().repairs.find((r) => r.id === String(req.params.id));
    const actor = resolveActor(req, targetRepair?.mode);
    try {
      const repair = approveRepairAction(String(req.params.id), actor.actor, actor.role);
      return res.json({ repair });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval failed';
      return res.status(msg.includes('Authorization') ? 403 : 400).json({ error: msg });
    }
  });

  app.post('/api/fixes/:id/apply', (req: Request, res: Response) => {
    const parsed = ApplyRepairSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid apply payload', details: parsed.error.flatten() });
    }
    const targetRepair = sentinelStore.getState().repairs.find((r) => r.id === String(req.params.id));
    const actor = resolveActor(req, targetRepair?.mode);
    try {
      const result = applyRepairAction({
        repairId: String(req.params.id),
        target: parsed.data.target,
        actor: actor.actor,
        role: actor.role,
        explicitConfirmation: parsed.data.explicitConfirmation,
      });
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Repair apply failed';
      const status = msg.includes('Administrator') || msg.includes('Authorization') ? 403 : 400;
      return res.status(status).json({ error: msg });
    }
  });

  app.post('/api/fixes/:id/rollback', (req: Request, res: Response) => {
    const parsed = RollbackSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Rollback requires a brief reason (min 3 characters).' });
    }
    const targetRepair = sentinelStore.getState().repairs.find((r) => r.id === String(req.params.id));
    const actor = resolveActor(req, targetRepair?.mode);
    try {
      const result = rollbackRepairAction({
        repairId: String(req.params.id),
        actor: actor.actor,
        role: actor.role,
        reason: parsed.data.reason,
      });
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Rollback failed';
      return res.status(msg.includes('Authorization') ? 403 : 400).json({ error: msg });
    }
  });

  // --- FIX HISTORY ---
  app.get('/api/history', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const outcome = String(req.query.outcome ?? 'ALL').toUpperCase();
    const service = String(req.query.service ?? 'ALL');

    const items = sentinelStore.getState().fixHistory.filter((entry) => {
      if (entry.mode !== mode) return false;
      if (outcome !== 'ALL' && entry.finalOutcome !== outcome) return false;
      if (service !== 'ALL' && entry.service !== service) return false;
      if (search) {
        const hay = `${entry.id} ${entry.incidentId} ${entry.errorType} ${entry.rootCause} ${entry.repairAction} ${entry.service}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    res.json({ items, total: items.length });
  });

  // --- INTEGRATIONS ---
  app.get('/api/integrations', (_req: Request, res: Response) => {
    res.json({ items: sentinelStore.getState().integrations });
  });

  app.post('/api/integrations/:provider/configure', (req: Request, res: Response) => {
    const provider = req.params.provider as IntegrationProvider;
    if (!VALID_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `Unsupported provider: ${provider}` });
    }
    const parsed = IntegrationConfigureSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid integration configuration', details: parsed.error.flatten() });
    }
    const actor = resolveActor(req);
    const updated = configureIntegration(provider, parsed.data);
    sentinelStore.addAudit({
      actor: actor.actor,
      role: actor.role,
      action: 'CONFIGURE_INTEGRATION',
      targetId: provider,
      mode: sentinelStore.getState().settings.operatingMode,
      status: 'SUCCESS',
      details: `Updated configuration for ${provider} (secrets stored server-side).`,
    });
    return res.json({ integration: updated });
  });

  app.post('/api/integrations/:provider/test', async (req: Request, res: Response) => {
    const provider = req.params.provider as IntegrationProvider;
    if (!VALID_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `Unsupported provider: ${provider}` });
    }
    const result = await testIntegrationConnection(provider);
    return res.json(result);
  });

  app.post('/api/integrations/:provider/disconnect', (req: Request, res: Response) => {
    const provider = req.params.provider as IntegrationProvider;
    if (!VALID_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `Unsupported provider: ${provider}` });
    }
    const clearSecrets = Boolean(req.body?.clearSecrets);
    const updated = disconnectIntegration(provider, clearSecrets);
    return res.json({ integration: updated });
  });

  // --- MONITORING START / STOP ---
  app.post('/api/monitoring/start', (req: Request, res: Response) => {
    const state = sentinelStore.getState();
    const mode = getModeParam(req);
    const connected = state.integrations.filter((i) => i.status === 'CONNECTED');
    if (mode === 'LIVE' && connected.length === 0) {
      return res.status(400).json({
        error: 'No monitoring source is connected in LIVE mode. Configure and test an integration first.',
      });
    }
    state.settings.monitoringActive = true;
    connected.forEach((c) => {
      c.monitoringActive = true;
    });
    sentinelStore.save();
    publishStreamEvent('monitoring_status', mode, { monitoringActive: true, sources: connected.map((c) => c.provider) });
    return res.json({ monitoringActive: true, connectedSources: connected.map((c) => c.provider) });
  });

  app.post('/api/monitoring/stop', (req: Request, res: Response) => {
    const state = sentinelStore.getState();
    const mode = getModeParam(req);
    state.settings.monitoringActive = false;
    state.integrations.forEach((c) => {
      c.monitoringActive = false;
    });
    sentinelStore.save();
    publishStreamEvent('monitoring_status', mode, { monitoringActive: false });
    return res.json({ monitoringActive: false });
  });

  // --- SETTINGS & AUDIT ---
  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json({
      settings: sentinelStore.getState().settings,
      geminiConfigured: isGeminiConfigured(),
      model: SENTINEL_GEMINI_MODEL,
      apiBaseUrl: process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL : `http://localhost:${PORT}`,
    });
  });

  app.patch('/api/settings', (req: Request, res: Response) => {
    const parsed = SettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid settings update', details: parsed.error.flatten() });
    }
    const state = sentinelStore.getState();
    Object.assign(state.settings, parsed.data);
    sentinelStore.save();
    return res.json({ settings: state.settings });
  });

  app.post('/api/demo/reset', (_req: Request, res: Response) => {
    sentinelStore.resetDemoData();
    return res.json({ reset: true });
  });

  app.get('/api/audit', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const items = sentinelStore.getState().auditLogs.filter((a) => a.mode === mode).slice(0, 100);
    res.json({ items, total: items.length });
  });

  // --- SENTINEL AI CONVERSATIONAL & MULTILINGUAL VOICE ENDPOINTS ---
  const resolveChatOwner = (req: Request, actor: AuthenticatedActor): string => {
    if (actor.authenticated && actor.actor) {
      return `user:${actor.actor.toLowerCase()}`;
    }
    const sessionHeader = String(req.headers['x-sentinel-chat-session'] ?? '').trim();
    const safeSession = sessionHeader.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (safeSession.length >= 6) {
      return `session:${safeSession}`;
    }
    return `actor:${actor.actor.toLowerCase()}`;
  };

  const ChatCreateSchema = z.object({
    mode: z.enum(['DEMO', 'LIVE']).optional(),
    preferredLanguage: z.enum(['auto', 'en', 'ta', 'hi', 'te', 'kn', 'ml']).optional().default('auto'),
    title: z.string().max(120).optional(),
    activeIncidentId: z.string().max(64).nullable().optional(),
  });

  const ChatStreamSchema = z.object({
    message: z.string().max(20_000).optional().default(''),
    inputMode: z.enum(['text', 'voice']).optional().default('text'),
    preferredLanguage: z.enum(['auto', 'en', 'ta', 'hi', 'te', 'kn', 'ml']).optional(),
    regenerate: z.boolean().optional().default(false),
    attachment: z
      .object({
        filename: z.string().min(1).max(160),
        content: z.string().min(1).max(200_000),
      })
      .nullable()
      .optional(),
  });

  const VoiceTranscribeSchema = z.object({
    audioBase64: z.string().min(32).max(12_000_000),
    mimeType: z.string().min(3).max(80).default('audio/webm'),
    preferredLanguage: z.enum(['auto', 'en', 'ta', 'hi', 'te', 'kn', 'ml']).optional().default('auto'),
    sessionLanguage: z.enum(['en', 'ta', 'hi', 'te', 'kn', 'ml']).optional().default('en'),
  });

  const VoiceSynthesizeSchema = z.object({
    text: z.string().min(1).max(12_000),
    language: z.enum(['en', 'ta', 'hi', 'te', 'kn', 'ml']).optional().default('en'),
  });

  app.get('/api/chat/languages', (_req: Request, res: Response) => {
    res.json({
      languages: LANGUAGE_LIST,
      voice: {
        sttSupported: isGeminiConfigured(),
        ttsSupported: isGeminiConfigured(),
        sttModel: SENTINEL_TRANSCRIBE_MODEL,
        ttsModel: SENTINEL_TTS_MODEL,
      },
    });
  });

  app.get('/api/chat/conversations', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const actor = resolveActor(req, mode);
    const ownerId = resolveChatOwner(req, actor);
    const items = chatStore.listConversations(ownerId, mode);
    res.json({ items, total: items.length });
  });

  app.post('/api/chat/conversations', (req: Request, res: Response) => {
    const parsed = ChatCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid conversation creation payload', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const actor = resolveActor(req, mode);
    const ownerId = resolveChatOwner(req, actor);
    const conversation = chatStore.createConversation({
      ownerId,
      mode,
      preferredLanguage: parsed.data.preferredLanguage,
      title: parsed.data.title,
      activeIncidentId: parsed.data.activeIncidentId ?? null,
    });
    return res.status(201).json({ conversation, summary: chatStore.getSummary(conversation) });
  });

  app.get('/api/chat/conversations/:id', (req: Request, res: Response) => {
    const actor = resolveActor(req);
    const ownerId = resolveChatOwner(req, actor);
    const conversation = chatStore.getConversation(String(req.params.id), ownerId);
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    return res.json({ conversation });
  });

  app.patch('/api/chat/conversations/:id', (req: Request, res: Response) => {
    const actor = resolveActor(req);
    const ownerId = resolveChatOwner(req, actor);
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const prefRaw = typeof req.body?.preferredLanguage === 'string' ? req.body.preferredLanguage : undefined;
    const preferredLanguage: SupportedLanguageCode | undefined =
      prefRaw && isValidLanguageCode(prefRaw) ? prefRaw : undefined;
    const updated = chatStore.updateConversationMeta(String(req.params.id), ownerId, {
      title,
      preferredLanguage,
    });
    if (!updated) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    return res.json({ conversation: updated, summary: chatStore.getSummary(updated) });
  });

  app.post('/api/chat/conversations/:id/clear', (req: Request, res: Response) => {
    const actor = resolveActor(req);
    const ownerId = resolveChatOwner(req, actor);
    const cleared = chatStore.clearMessages(String(req.params.id), ownerId);
    if (!cleared) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    return res.json({ conversation: cleared, summary: chatStore.getSummary(cleared) });
  });

  app.post('/api/chat/conversations/:id/action-executed', (req: Request, res: Response) => {
    const actor = resolveActor(req);
    const ownerId = resolveChatOwner(req, actor);
    const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : 'Completed';
    if (!messageId) {
      return res.status(400).json({ error: 'messageId is required.' });
    }
    const updated = chatStore.markPendingActionExecuted(String(req.params.id), ownerId, messageId, note);
    if (!updated) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    return res.json({ conversation: updated });
  });

  app.delete('/api/chat/conversations/:id', (req: Request, res: Response) => {
    const actor = resolveActor(req);
    const ownerId = resolveChatOwner(req, actor);
    const deleted = chatStore.deleteConversation(String(req.params.id), ownerId);
    if (!deleted) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    return res.json({ deleted: true });
  });

  app.post('/api/chat/conversations/:id/stream', async (req: Request, res: Response) => {
    const parsed = ChatStreamSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid chat message payload', details: parsed.error.flatten() });
    }
    if (!parsed.data.regenerate && !parsed.data.message.trim() && !parsed.data.attachment) {
      return res.status(400).json({ error: 'Message text or an attached log file is required.' });
    }

    const baseActor = resolveActor(req);
    const ownerId = resolveChatOwner(req, baseActor);
    const conversation = chatStore.getConversation(String(req.params.id), ownerId);
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    const actor = resolveActor(req, conversation.mode);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let streamClosed = false;
    req.on('close', () => {
      streamClosed = true;
      abortController.abort();
    });

    const emit = (event: unknown) => {
      if (streamClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      await streamSentinelAssistantTurn({
        conversation,
        ownerId,
        actor: actor.actor,
        role: actor.role,
        userMessage: parsed.data.message,
        inputMode: parsed.data.inputMode,
        preferredLanguage: parsed.data.preferredLanguage,
        attachment: parsed.data.attachment ?? null,
        regenerate: parsed.data.regenerate,
        signal: abortController.signal,
        emit,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Assistant response failed.';
      emit({ type: 'error', error: msg });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    const parsed = VoiceTranscribeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid audio transcription payload', details: parsed.error.flatten() });
    }
    try {
      const result = await transcribeAudioWithGemini({
        audioBase64: parsed.data.audioBase64,
        mimeType: parsed.data.mimeType,
        preferredLanguage: parsed.data.preferredLanguage,
      });
      const detectedLanguage = detectLanguageFromText(
        result.transcript,
        parsed.data.preferredLanguage,
        parsed.data.sessionLanguage
      );
      return res.json({
        transcript: result.transcript,
        detectedLanguage,
        modelUsed: result.modelUsed,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech transcription failed.';
      return res.status(mapAgentErrorStatus(msg)).json({ error: msg });
    }
  });

  app.post('/api/voice/synthesize', async (req: Request, res: Response) => {
    const parsed = VoiceSynthesizeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid speech synthesis payload', details: parsed.error.flatten() });
    }
    const langCode: ResolvedLanguageCode = parsed.data.language;
    const langMeta = SUPPORTED_LANGUAGES[langCode];
    const spokenText = prepareTextForSpeech(parsed.data.text, langCode);
    if (!spokenText) {
      return res.status(400).json({ error: 'No speakable content found in the response.' });
    }
    try {
      const result = await synthesizeSpeechWithGemini({
        text: spokenText,
        languageName: `${langMeta.name} (${langMeta.nativeName})`,
      });
      return res.json({
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        spokenText,
        language: langCode,
        modelUsed: result.modelUsed,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech synthesis failed.';
      return res.status(mapAgentErrorStatus(msg)).json({ error: msg });
    }
  });

  // --- WEBSITE URL ANALYSIS, HISTORY COMPARISON & AUTHORIZED AUTONOMOUS CRASH RECOVERY ---
  const urlScanLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'URL scan rate limit exceeded. Please wait a minute before scanning more websites.' },
  });

  app.post('/api/url-analysis/scan', urlScanLimiter, async (req: Request, res: Response) => {
    const parsed = UrlScanSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid website URL payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const actor = resolveActor(req, mode);
    try {
      const report = await runWebsiteUrlInvestigation({
        url: parsed.data.url,
        mode,
        actor: actor.actor,
      });
      return res.status(201).json({ report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Website URL investigation failed.';
      const status = msg.toLowerCase().includes('blocked') || msg.toLowerCase().includes('invalid url') ? 400 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  app.get('/api/url-analysis/history', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const statusFilter = String(req.query.status ?? 'ALL');

    const items = sentinelStore.getState().websiteScans.filter((scan) => {
      if (scan.mode !== mode) return false;
      if (statusFilter !== 'ALL' && scan.overallStatus !== statusFilter) return false;
      if (search) {
        const hay = `${scan.scanId} ${scan.websiteUrl} ${scan.hostname} ${scan.overallStatus} ${scan.rootCauseReport.mostLikelyRootCause}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
    return res.json({ items, total: items.length });
  });

  app.get('/api/url-analysis/scans/:scanId', (req: Request, res: Response) => {
    const scan = sentinelStore.getState().websiteScans.find((s) => s.scanId === String(req.params.scanId));
    if (!scan) {
      return res.status(404).json({ error: `Website scan ${req.params.scanId} not found.` });
    }
    return res.json({ report: scan });
  });

  app.get('/api/url-analysis/compare', (req: Request, res: Response) => {
    const scanA = String(req.query.scanA ?? '').trim();
    const scanB = String(req.query.scanB ?? '').trim();
    if (!scanA || !scanB) {
      return res.status(400).json({ error: 'Both scanA and scanB query parameters are required.' });
    }
    try {
      const comparison = compareWebsiteScans(scanA, scanB);
      return res.json(comparison);
    } catch (err) {
      return res.status(404).json({ error: err instanceof Error ? err.message : 'Unable to compare scans.' });
    }
  });

  app.get('/api/authorized-websites', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const items = sentinelStore.getState().authorizedWebsites.filter((w) => w.mode === mode);
    return res.json({ items, total: items.length });
  });

  app.post('/api/authorized-websites', (req: Request, res: Response) => {
    const parsed = RegisterAuthorizedWebsiteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid authorized website payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required to register authorized websites.' });
    }
    try {
      const website = registerAuthorizedWebsite({
        url: parsed.data.url,
        mode,
        actor: actor.actor,
        verificationMethod: parsed.data.verificationMethod,
        targetInfrastructure: parsed.data.targetInfrastructure,
        recoveryEndpointUrl: parsed.data.recoveryEndpointUrl,
        rollbackEndpointUrl: parsed.data.rollbackEndpointUrl,
        recoverySecret: parsed.data.recoverySecret,
        autoRepairEnabled: parsed.data.autoRepairEnabled,
        allowedOperations: parsed.data.allowedOperations,
        monitoringIntervalSec: parsed.data.monitoringIntervalSec,
      });
      return res.status(201).json({ website });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register website.' });
    }
  });

  app.post('/api/authorized-websites/:id/verify', async (req: Request, res: Response) => {
    const site = sentinelStore.getState().authorizedWebsites.find((w) => w.id === String(req.params.id));
    const actor = resolveActor(req, site?.mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required.' });
    }
    try {
      const result = await verifyAuthorizedWebsiteOwnership(String(req.params.id), actor.actor);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Ownership verification failed.' });
    }
  });

  app.patch('/api/authorized-websites/:id', (req: Request, res: Response) => {
    const parsed = UpdateAuthorizedWebsiteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid policy update payload.', details: parsed.error.flatten() });
    }
    const site = sentinelStore.getState().authorizedWebsites.find((w) => w.id === String(req.params.id));
    const actor = resolveActor(req, site?.mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required.' });
    }
    try {
      const website = updateAuthorizedWebsite(String(req.params.id), parsed.data, actor.actor);
      return res.json({ website });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update website policy.' });
    }
  });

  app.delete('/api/authorized-websites/:id', (req: Request, res: Response) => {
    const site = sentinelStore.getState().authorizedWebsites.find((w) => w.id === String(req.params.id));
    const actor = resolveActor(req, site?.mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required.' });
    }
    const deleted = deleteAuthorizedWebsite(String(req.params.id), actor.actor);
    if (!deleted) {
      return res.status(404).json({ error: 'Authorized website not found.' });
    }
    return res.json({ deleted: true });
  });

  app.post('/api/authorized-websites/:id/monitoring', (req: Request, res: Response) => {
    const parsed = WebsiteMonitoringToggleSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid monitoring schedule payload.' });
    }
    const site = sentinelStore.getState().authorizedWebsites.find((w) => w.id === String(req.params.id));
    const actor = resolveActor(req, site?.mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required.' });
    }
    try {
      const website = setAuthorizedWebsiteMonitoring(
        String(req.params.id),
        parsed.data.enabled,
        parsed.data.intervalSec,
        actor.actor
      );
      return res.json({ website });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update website monitoring.' });
    }
  });

  app.post('/api/authorized-websites/:id/rollback', async (req: Request, res: Response) => {
    const parsed = WebsiteRollbackSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Rollback reason (min 3 characters) is required.' });
    }
    const site = sentinelStore.getState().authorizedWebsites.find((w) => w.id === String(req.params.id));
    const actor = resolveActor(req, site?.mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required.' });
    }
    try {
      const result = await executeAuthorizedWebsiteRollback({
        websiteId: String(req.params.id),
        scanId: parsed.data.scanId,
        reason: parsed.data.reason,
        actor: actor.actor,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Website rollback failed.' });
    }
  });

  // --- HAWKEYE UNIFIED AGENT ENDPOINTS ---
  app.get('/api/hawkeye/status', (req: Request, res: Response) => {
    const mode = req.query.mode ? getModeParam(req) : undefined;
    return res.json({ status: getHawkeyeStatus(mode) });
  });

  app.post('/api/hawkeye/toggle', (req: Request, res: Response) => {
    const parsed = HawkeyeToggleSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid HAWKEYE toggle payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required to toggle HAWKEYE.' });
    }
    try {
      const status = setHawkeyeEnabled({
        enabled: parsed.data.enabled,
        cancelActive: parsed.data.cancelActive,
        actor: actor.actor,
        role: actor.role,
        mode,
      });
      return res.json({ status });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to toggle HAWKEYE.' });
    }
  });

  app.patch('/api/hawkeye/config', (req: Request, res: Response) => {
    const parsed = HawkeyeConfigPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid HAWKEYE configuration payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required to configure HAWKEYE.' });
    }
    try {
      const { mode: _omitMode, ...patch } = parsed.data;
      const status = updateHawkeyeConfig({
        patch,
        actor: actor.actor,
        role: actor.role,
        mode,
      });
      return res.json({ status });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update HAWKEYE configuration.' });
    }
  });

  app.post('/api/hawkeye/run', async (req: Request, res: Response) => {
    const parsed = HawkeyeRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid HAWKEYE run payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const actor = resolveActor(req, mode);
    if (!isHawkeyeEnabled()) {
      return res.status(409).json({
        error: 'HAWKEYE is currently disabled. Enable HAWKEYE in the AI Agent Control Center or HAWKEYE Configuration first.',
      });
    }
    try {
      if (parsed.data.websiteUrl?.trim()) {
        const report = await runWebsiteUrlInvestigation({
          url: parsed.data.websiteUrl.trim(),
          mode,
          actor: actor.actor,
        });
        return res.status(201).json({
          report,
          status: getHawkeyeStatus(mode),
        });
      }
      if (parsed.data.incidentId?.trim()) {
        const result = await runHawkeyeIncidentWorkflow({
          incidentId: parsed.data.incidentId.trim(),
          actor: actor.actor,
          triggerSource: 'HAWKEYE_WORKSPACE',
        });
        return res.json({
          ...result,
          status: getHawkeyeStatus(mode),
        });
      }
      return res.status(400).json({ error: 'Provide either incidentId or websiteUrl to run HAWKEYE.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HAWKEYE execution failed.';
      return res.status(mapAgentErrorStatus(msg)).json({ error: msg });
    }
  });

  app.post('/api/hawkeye/cancel', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied: Engineer or Administrator role required.' });
    }
    const executionId = typeof req.body?.executionId === 'string' ? req.body.executionId : undefined;
    const cancelled = cancelHawkeyeExecution(executionId, actor.actor);
    return res.json({ cancelled, status: getHawkeyeStatus(mode) });
  });

  // ===========================================================================
  // ADAPTIVE INTELLIGENCE & LEARNING AGENT API (SQLite Operational Memory)
  // ===========================================================================

  app.get('/api/learning/dashboard', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    try {
      const dashboard = learningAgent.getDashboardSnapshot(mode, projectId);
      return res.json({ dashboard });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load Learning Agent dashboard.',
      });
    }
  });

  app.post('/api/learning/toggle', (req: Request, res: Response) => {
    const parsed = LearningToggleSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid toggle payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Authorization denied: Engineer or Administrator role required to enable or disable LEARNING AGENT.',
      });
    }
    try {
      const config = learningAgent.setEnabled(
        parsed.data.enabled,
        actor.actor,
        actor.role,
        mode,
        projectId
      );
      const dashboard = learningAgent.getDashboardSnapshot(mode, projectId);
      return res.json({ config, dashboard });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to toggle Learning Agent.',
      });
    }
  });

  app.get('/api/learning/memory', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    const limit = Math.max(1, Math.min(500, Number(req.query.limit ?? 100) || 100));
    try {
      const records = learningAgent.getDb().listIncidentMemory(mode, projectId, limit);
      return res.json({ records, mode, projectId });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query SQLite operational memory.',
      });
    }
  });

  app.post('/api/learning/memory', (req: Request, res: Response) => {
    const parsed = LearningMemoryCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid incident memory payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Authorization denied: Engineer or Administrator role required to record operational memory.',
      });
    }
    try {
      const incidentId =
        parsed.data.incidentId?.trim() ||
        `INC-${mode}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const { record, created } = learningAgent.recordIncidentInMemory({
        incidentId,
        mode,
        projectId,
        incidentTimestamp: parsed.data.incidentTimestamp || new Date().toISOString(),
        serviceIdentifier: parsed.data.serviceIdentifier,
        incidentType: parsed.data.incidentType,
        errorCategory: parsed.data.errorCategory,
        errorSeverity: parsed.data.errorSeverity,
        cpuUsage: parsed.data.cpuUsage ?? null,
        memoryUsage: parsed.data.memoryUsage ?? null,
        errorLogs: parsed.data.errorLogs,
        stackTrace: parsed.data.stackTrace ?? null,
        identifiedRootCause: parsed.data.identifiedRootCause ?? null,
        rootCauseConfidence: parsed.data.rootCauseConfidence ?? null,
        recommendedRecovery: parsed.data.recommendedRecovery ?? null,
        softwareVersion: parsed.data.softwareVersion ?? null,
        infrastructureContext: parsed.data.infrastructureContext ?? null,
      });
      learningAgent.refreshInsights(mode, projectId);
      return res.status(created ? 201 : 200).json({ record, created });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to persist incident memory record.',
      });
    }
  });

  app.get('/api/learning/compare/:incidentId', async (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    const incidentId = String(req.params.incidentId || '').trim();
    if (!incidentId) {
      return res.status(400).json({ error: 'incidentId is required.' });
    }
    try {
      const comparison = await learningAgent.getIncidentComparison(incidentId, mode, projectId);
      if (!comparison.currentIncident) {
        return res.status(404).json({ error: `Incident ${incidentId} not found in SQLite Operational Memory.` });
      }
      return res.json({ comparison });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to compare historical incidents.',
      });
    }
  });

  app.post('/api/learning/analyze/:incidentId', async (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Authorization denied: Engineer or Administrator role required to run adaptive analysis.',
      });
    }
    const incidentId = String(req.params.incidentId || '').trim();
    if (!incidentId) {
      return res.status(400).json({ error: 'incidentId is required.' });
    }
    try {
      // Ensure Sentinel incident exists in SQLite if triggered from a tracked incident
      const tracked = sentinelStore
        .getState()
        .incidents.find((i) => i.mode === mode && i.id === incidentId);
      if (tracked && !learningAgent.getDb().getIncidentMemoryById(incidentId)) {
        learningAgent.syncSentinelIncident(tracked, { projectId });
      }

      const useModelRefinement = Boolean(req.body?.useModelRefinement);
      const recommendation = await learningAgent.analyzeIncidentForHawkeye({
        incidentId,
        mode,
        projectId,
        useModelRefinement,
      });
      if (tracked) {
        tracked.learningRecommendation = recommendation;
        sentinelStore.save();
      }
      const comparison = await learningAgent.getIncidentComparison(incidentId, mode, projectId);
      const dashboard = learningAgent.getDashboardSnapshot(mode, projectId);
      return res.json({ recommendation, comparison, dashboard });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Adaptive analysis failed.';
      return res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.post('/api/learning/feedback', (req: Request, res: Response) => {
    const parsed = LearningFeedbackSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid recovery feedback payload.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Authorization denied: Engineer or Administrator role required to submit recovery verification feedback.',
      });
    }
    try {
      const normalizeHealth = (
        h: z.infer<typeof HealthIndicatorInputSchema>
      ) =>
        h
          ? {
              capturedAt: h.capturedAt || new Date().toISOString(),
              websiteAvailable: h.websiteAvailable ?? null,
              httpStatus: h.httpStatus ?? null,
              appHealthy: h.appHealthy ?? null,
              responseTimeMs: h.responseTimeMs ?? null,
              errorFrequencyPerMin: h.errorFrequencyPerMin ?? null,
              cpuUtilizationPct: h.cpuUtilizationPct ?? null,
              memoryUtilizationPct: h.memoryUtilizationPct ?? null,
              serviceAvailable: h.serviceAvailable ?? null,
              logErrorSummary: h.logErrorSummary ?? null,
            }
          : null;

      const result = learningAgent.recordVerifiedRecoveryOutcome({
        incidentId: parsed.data.incidentId,
        mode,
        projectId,
        recoveryMethod: parsed.data.recoveryMethod,
        recommendedBy: parsed.data.recommendedBy,
        executedBy: parsed.data.executedBy,
        executionSucceeded: parsed.data.executionSucceeded,
        durationSec: parsed.data.durationSec ?? null,
        preHealth: normalizeHealth(parsed.data.preHealth),
        postHealth: normalizeHealth(parsed.data.postHealth),
        sourceAgent: parsed.data.sourceAgent,
        agentExecutionDetails: parsed.data.agentExecutionDetails ?? null,
      });

      const dashboard = learningAgent.getDashboardSnapshot(mode, projectId);
      return res.status(201).json({ ...result, dashboard });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to record recovery verification feedback.';
      return res.status(msg.includes('does not exist') ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/learning/backup', async (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Authorization denied: Engineer or Administrator role required to create SQLite backups.',
      });
    }
    try {
      const backupFile = await learningAgent.createBackup(actor.actor, actor.role, mode, projectId);
      const dashboard = learningAgent.getDashboardSnapshot(mode, projectId);
      return res.status(201).json({ backup: backupFile, dashboard });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'SQLite backup failed.',
      });
    }
  });

  app.post('/api/learning/retention', (req: Request, res: Response) => {
    const parsed = LearningRetentionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid retention configuration.', details: parsed.error.flatten() });
    }
    const mode = parsed.data.mode ?? getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Authorization denied: Engineer or Administrator role required to configure retention policy.',
      });
    }
    try {
      const result = learningAgent.updateRetentionConfig(
        parsed.data.retentionMaxDays,
        parsed.data.retentionMaxRecords,
        actor.actor,
        actor.role,
        mode,
        projectId
      );
      const dashboard = learningAgent.getDashboardSnapshot(mode, projectId);
      return res.json({ ...result, dashboard });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to apply retention policy.',
      });
    }
  });

  // --- APPLICATION DEBUGGER (WEB & ANDROID) + REAL-TIME ERROR PREDICTION ---
  const DebuggerFileInputSchema = z.object({
    name: z.string().min(1).max(240),
    content: z.string().min(1).max(16_000_000),
    encoding: z.enum(['utf8', 'base64']).optional().default('utf8'),
    sizeBytes: z.number().int().min(0).max(20_000_000).optional(),
  });

  const WebDebuggerAnalyzeSchema = z.object({
    mode: z.enum(['DEMO', 'LIVE']).optional(),
    websiteUrl: z.string().max(2048).optional(),
    pastedLogs: z.string().max(4_000_000).optional(),
    files: z.array(DebuggerFileInputSchema).max(6).optional().default([]),
  });

  const AndroidDebuggerAnalyzeSchema = z.object({
    mode: z.enum(['DEMO', 'LIVE']).optional(),
    metadata: z
      .object({
        appName: z.string().max(160).optional(),
        packageName: z.string().max(200).optional(),
        deviceModel: z.string().max(140).optional(),
        androidVersion: z.string().max(40).optional(),
        approxErrorTime: z.string().max(80).optional(),
        issueDescription: z.string().max(2000).optional(),
      })
      .optional(),
    files: z.array(DebuggerFileInputSchema).min(1, 'Upload at least one Android diagnostic file or bug report.').max(6),
  });

  app.get('/api/debugger/sessions', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    const sessions = listDebuggerSessions(mode);
    const predictions = getRealTimePredictionsSnapshot(mode, projectId);
    return res.json({ sessions, predictions, total: sessions.length });
  });

  app.get('/api/debugger/predictions', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const projectId = getProjectIdParam(req);
    const predictions = getRealTimePredictionsSnapshot(mode, projectId);
    return res.json({ predictions });
  });

  app.get('/api/debugger/sessions/:id', (req: Request, res: Response) => {
    const session = getDebuggerSessionById(String(req.params.id));
    if (!session) {
      return res.status(404).json({ error: `Debugger session ${req.params.id} not found.` });
    }
    return res.json({ session });
  });

  app.post('/api/debugger/web/analyze', async (req: Request, res: Response) => {
    const parsed = WebDebuggerAnalyzeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid Web Application Debugger payload.',
        details: parsed.error.flatten(),
      });
    }
    const hasFiles = parsed.data.files.length > 0;
    const hasPasted = Boolean(parsed.data.pastedLogs && parsed.data.pastedLogs.trim().length > 0);
    const hasUrl = Boolean(parsed.data.websiteUrl && parsed.data.websiteUrl.trim().length > 0);
    if (!hasFiles && !hasPasted && !hasUrl) {
      return res.status(400).json({
        error: 'Upload at least one log file, paste error logs, or enter a website URL to analyze.',
      });
    }

    const mode = parsed.data.mode ?? getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (mode === 'LIVE' && actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Sign in with an Engineer or Administrator account to run Web Application Debugger analyses in Live mode.',
      });
    }

    try {
      const result = await runWebApplicationDebugAnalysis({
        mode,
        actor: actor.actor,
        projectId,
        websiteUrl: parsed.data.websiteUrl,
        pastedLogs: parsed.data.pastedLogs,
        files: parsed.data.files,
      });
      return res.status(201).json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Web Application Debugger analysis failed.',
      });
    }
  });

  app.post('/api/debugger/android/analyze', async (req: Request, res: Response) => {
    const parsed = AndroidDebuggerAnalyzeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid Android Bug Report analysis payload.',
        details: parsed.error.flatten(),
      });
    }

    const mode = parsed.data.mode ?? getModeParam(req);
    const projectId = getProjectIdParam(req);
    const actor = resolveActor(req, mode);
    if (mode === 'LIVE' && actor.role === 'viewer') {
      return res.status(403).json({
        error: 'Sign in with an Engineer or Administrator account to run Android Bug Report analyses in Live mode.',
      });
    }

    try {
      const result = await runAndroidApplicationDebugAnalysis({
        mode,
        actor: actor.actor,
        projectId,
        metadata: parsed.data.metadata,
        files: parsed.data.files,
      });
      return res.status(201).json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Android Bug Report analysis failed.',
      });
    }
  });

  app.delete('/api/debugger/sessions/:id', (req: Request, res: Response) => {
    const mode = getModeParam(req);
    const actor = resolveActor(req, mode);
    if (mode === 'LIVE' && actor.role === 'viewer') {
      return res.status(403).json({ error: 'Authorization denied.' });
    }
    const deleted = deleteDebuggerSessionById(String(req.params.id));
    if (!deleted) {
      return res.status(404).json({ error: 'Debugger session not found.' });
    }
    return res.json({ deleted: true });
  });

  // Return JSON 404 for any unmatched /api/* route (prevents SPA HTML fallback in dev)
  app.all('/api/*', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'API route not found' });
  });

  // --- FRONTEND SERVING (Vite dev middleware or built dist/) ---
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ error: 'API route not found' });
        }
        return res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Project Sentinel server running on http://0.0.0.0:${PORT} (mode=${sentinelStore.getState().settings.operatingMode})`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Project Sentinel server:', err);
  process.exit(1);
});
