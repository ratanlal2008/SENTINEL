import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OperationalMemoryDB } from '../store/operationalMemoryDb';
import { AdaptiveLearningAgent } from '../agents/learningAgent';
import { evaluateRecoveryVerification } from './experienceEngine';

function createIsolatedAgent(): {
  agent: AdaptiveLearningAgent;
  db: OperationalMemoryDB;
  tmpDir: string;
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-learning-test-'));
  const dbPath = path.join(tmpDir, 'test_memory.sqlite');
  const db = new OperationalMemoryDB(dbPath);
  const agent = new AdaptiveLearningAgent(db, { emitEvents: false });
  return { agent, db, tmpDir };
}

test('Scenario A: Successful Previous Recovery is retrieved as supporting evidence with small-sample honesty', async () => {
  const { agent, db, tmpDir } = createIsolatedAgent();
  try {
    // Seed historical high-CPU incident + verified successful recovery (30s)
    agent.recordIncidentInMemory({
      incidentId: 'INC-HIST-CPU-01',
      mode: 'LIVE',
      projectId: 'proj-alpha',
      incidentTimestamp: '2026-11-20T10:00:00.000Z',
      serviceIdentifier: 'worker-service-prod',
      incidentType: 'High CPU utilization',
      errorCategory: 'Server',
      errorSeverity: 'HIGH',
      cpuUsage: 94,
      memoryUsage: 62,
      errorLogs: 'High CPU utilization detected on worker-service-prod: 94% CPU due to excessive background processes',
      identifiedRootCause: 'Excessive background processes saturating worker CPU cores',
      rootCauseConfidence: 88,
    });

    const feedbackRes = agent.recordVerifiedRecoveryOutcome({
      incidentId: 'INC-HIST-CPU-01',
      mode: 'LIVE',
      projectId: 'proj-alpha',
      recoveryMethod: 'Restart authorized test service',
      recommendedBy: 'HAWKEYE_AGENT',
      executedBy: 'HAWKEYE_AGENT',
      executionSucceeded: true,
      durationSec: 30,
      preHealth: {
        capturedAt: '2026-11-20T10:00:00.000Z',
        websiteAvailable: true,
        httpStatus: 503,
        appHealthy: false,
        responseTimeMs: 4200,
        errorFrequencyPerMin: 24,
        cpuUtilizationPct: 94,
        memoryUtilizationPct: 62,
        serviceAvailable: false,
        logErrorSummary: 'High CPU utilization saturating worker pool',
      },
      postHealth: {
        capturedAt: '2026-11-20T10:00:30.000Z',
        websiteAvailable: true,
        httpStatus: 200,
        appHealthy: true,
        responseTimeMs: 140,
        errorFrequencyPerMin: 0,
        cpuUtilizationPct: 28,
        memoryUtilizationPct: 48,
        serviceAvailable: true,
        logErrorSummary: null,
      },
    });
    assert.equal(feedbackRes.verification.outcome, 'SUCCESSFUL');

    // New similar incident arrives
    agent.recordIncidentInMemory({
      incidentId: 'INC-NEW-CPU-02',
      mode: 'LIVE',
      projectId: 'proj-alpha',
      incidentTimestamp: '2026-12-01T14:15:00.000Z',
      serviceIdentifier: 'worker-service-prod',
      incidentType: 'High CPU utilization',
      errorCategory: 'Server',
      errorSeverity: 'HIGH',
      cpuUsage: 92,
      memoryUsage: 60,
      errorLogs: 'High CPU utilization spike (92%) with excessive background processes queued',
      identifiedRootCause: 'Possible excessive background processes consuming CPU',
      rootCauseConfidence: 82,
    });

    const rec = await agent.analyzeIncidentForHawkeye({
      incidentId: 'INC-NEW-CPU-02',
      mode: 'LIVE',
      projectId: 'proj-alpha',
    });

    assert.equal(rec.learningEnabled, true);
    assert.equal(rec.hasHistoricalEvidence, true);
    assert.equal(rec.similarIncidentsCount, 1);
    assert.equal(rec.similarIncidents[0].incidentId, 'INC-HIST-CPU-01');
    assert.equal(rec.similarIncidents[0].matchTier, 'EXACT');
    assert.equal(rec.recommendedRecovery, 'Restart authorized test service');
    assert.equal(rec.sampleSize, 1);
    assert.equal(rec.historicalSuccessRatePct, 100);
    // Must honestly warn about small sample size (n < 3) and treat history as evidence, not guarantee
    assert.ok(rec.uncertaintyNotice && rec.uncertaintyNotice.includes('n = 1'));
    assert.match(rec.rationale, /supporting evidence|Verify that current root cause/i);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Scenario B: Failed Previous Recovery warns against blindly repeating failed restart and recommends alternatives', async () => {
  const { agent, db, tmpDir } = createIsolatedAgent();
  try {
    agent.recordIncidentInMemory({
      incidentId: 'INC-HIST-DB-01',
      mode: 'LIVE',
      projectId: 'proj-beta',
      incidentTimestamp: '2026-11-22T09:00:00.000Z',
      serviceIdentifier: 'checkout-db-cluster',
      incidentType: 'Database Connection Failure',
      errorCategory: 'Database',
      errorSeverity: 'CRITICAL',
      cpuUsage: 35,
      memoryUsage: 74,
      errorLogs: 'FATAL: password authentication failed / connection pool exhausted on checkout-db-cluster',
      identifiedRootCause: 'Misconfigured database credentials and exhausted pool config',
      rootCauseConfidence: 86,
    });

    // Attempt 1: Service restart FAILED verification (errors persisted)
    const failedAttempt = agent.recordVerifiedRecoveryOutcome({
      incidentId: 'INC-HIST-DB-01',
      mode: 'LIVE',
      projectId: 'proj-beta',
      recoveryMethod: 'Restart application service',
      recommendedBy: 'HAWKEYE_AGENT',
      executedBy: 'HAWKEYE_AGENT',
      executionSucceeded: true,
      durationSec: 22,
      preHealth: {
        capturedAt: '2026-11-22T09:00:00.000Z',
        websiteAvailable: false,
        httpStatus: 500,
        appHealthy: false,
        responseTimeMs: 3000,
        errorFrequencyPerMin: 40,
        cpuUtilizationPct: 35,
        memoryUtilizationPct: 74,
        serviceAvailable: false,
        logErrorSummary: 'Database connection refused',
      },
      postHealth: {
        capturedAt: '2026-11-22T09:00:25.000Z',
        websiteAvailable: false,
        httpStatus: 500,
        appHealthy: false,
        responseTimeMs: 3100,
        errorFrequencyPerMin: 42,
        cpuUtilizationPct: 36,
        memoryUtilizationPct: 75,
        serviceAvailable: false,
        logErrorSummary: 'FATAL: database connection failed after restart',
      },
    });
    assert.equal(failedAttempt.verification.outcome, 'FAILED');

    // New similar DB connection failure incident arrives
    agent.recordIncidentInMemory({
      incidentId: 'INC-NEW-DB-02',
      mode: 'LIVE',
      projectId: 'proj-beta',
      incidentTimestamp: '2026-12-02T11:30:00.000Z',
      serviceIdentifier: 'checkout-db-cluster',
      incidentType: 'Database Connection Failure',
      errorCategory: 'Database',
      errorSeverity: 'CRITICAL',
      cpuUsage: 33,
      memoryUsage: 72,
      errorLogs: 'FATAL: connection pool exhausted on checkout-db-cluster database authentication error',
      identifiedRootCause: 'Database connection configuration or pool mismatch',
      rootCauseConfidence: 84,
    });

    const rec = await agent.analyzeIncidentForHawkeye({
      incidentId: 'INC-NEW-DB-02',
      mode: 'LIVE',
      projectId: 'proj-beta',
    });

    assert.equal(rec.hasHistoricalEvidence, true);
    assert.notEqual(rec.recommendedRecovery, 'Restart application service');
    assert.equal(rec.previouslyFailedMethods.length, 1);
    assert.equal(rec.previouslyFailedMethods[0].recoveryMethod, 'Restart application service');
    assert.equal(rec.requiresHumanInvestigation, true);
    assert.ok(rec.alternativeStrategies.length > 0);
    assert.match(rec.rationale, /failed|Avoid|Do not blindly repeat/i);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Scenario C: Brand-new unseen incident reports insufficient historical evidence transparently', async () => {
  const { agent, db, tmpDir } = createIsolatedAgent();
  try {
    agent.recordIncidentInMemory({
      incidentId: 'INC-UNIQUE-TLS-01',
      mode: 'LIVE',
      projectId: 'proj-gamma',
      incidentTimestamp: '2026-12-03T08:00:00.000Z',
      serviceIdentifier: 'edge-ingress-gateway',
      incidentType: 'OCSP Stapling Signature Mismatch',
      errorCategory: 'Server',
      errorSeverity: 'CRITICAL',
      cpuUsage: 18,
      memoryUsage: 40,
      errorLogs: 'TLS handshake aborted: OCSP stapled response signature mismatch from upstream CA',
      identifiedRootCause: 'Corrupted OCSP stapling cache entry on edge ingress',
      rootCauseConfidence: 79,
    });

    const rec = await agent.analyzeIncidentForHawkeye({
      incidentId: 'INC-UNIQUE-TLS-01',
      mode: 'LIVE',
      projectId: 'proj-gamma',
    });

    assert.equal(rec.learningEnabled, true);
    assert.equal(rec.hasHistoricalEvidence, false);
    assert.equal(rec.similarIncidentsCount, 0);
    assert.equal(rec.recommendedRecovery, null);
    assert.equal(rec.sampleSize, 0);
    assert.ok(rec.uncertaintyNotice && rec.uncertaintyNotice.includes('n = 0'));
    assert.match(rec.rationale, /current diagnostic evidence/i);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Scenario D: Recovery Verification never trusts command exit alone and stores verified outcomes for future learning', async () => {
  const { agent, db, tmpDir } = createIsolatedAgent();
  try {
    // Direct verification unit check: command OK with NO post health -> INCONCLUSIVE (never SUCCESSFUL)
    const noPost = evaluateRecoveryVerification(null, null, true, 'Clear Redis Cache');
    assert.equal(noPost.outcome, 'INCONCLUSIVE');
    assert.equal(noPost.healthImproved, false);

    // Command OK while HTTP 502 and errors persist -> FAILED (never SUCCESSFUL)
    const stillBroken = evaluateRecoveryVerification(
      {
        capturedAt: '2026-12-03T10:00:00Z',
        websiteAvailable: false,
        httpStatus: 502,
        appHealthy: false,
        responseTimeMs: 4000,
        errorFrequencyPerMin: 15,
        cpuUtilizationPct: 88,
        memoryUtilizationPct: 84,
        serviceAvailable: false,
        logErrorSummary: '502 Bad Gateway',
      },
      {
        capturedAt: '2026-12-03T10:01:00Z',
        websiteAvailable: false,
        httpStatus: 502,
        appHealthy: false,
        responseTimeMs: 4100,
        errorFrequencyPerMin: 16,
        cpuUtilizationPct: 89,
        memoryUtilizationPct: 85,
        serviceAvailable: false,
        logErrorSummary: '502 Bad Gateway still failing',
      },
      true,
      'Clear Redis Cache'
    );
    assert.equal(stillBroken.outcome, 'FAILED');
    assert.ok(stillBroken.failureReasons.length > 0);
    assert.ok(stillBroken.alternativeSuggested);

    // Persist incident, record verified success, verify SQLite retrieval in future incident
    agent.recordIncidentInMemory({
      incidentId: 'INC-FB-01',
      mode: 'DEMO',
      projectId: 'default',
      incidentTimestamp: '2026-12-03T12:00:00Z',
      serviceIdentifier: 'api-cache-layer',
      incidentType: 'Redis Memory Saturation',
      errorCategory: 'API',
      errorSeverity: 'HIGH',
      cpuUsage: 42,
      memoryUsage: 96,
      errorLogs: 'OOM command not allowed when used memory > maxmemory on api-cache-layer',
      identifiedRootCause: 'Unbounded session keys filling Redis cache memory',
      rootCauseConfidence: 91,
    });

    const verified = agent.recordVerifiedRecoveryOutcome({
      incidentId: 'INC-FB-01',
      mode: 'DEMO',
      projectId: 'default',
      recoveryMethod: 'Evict stale session keys and enforce TTL policy',
      recommendedBy: 'HAWKEYE_AGENT',
      executedBy: 'HAWKEYE_AGENT',
      executionSucceeded: true,
      durationSec: 19,
      preHealth: {
        capturedAt: '2026-12-03T12:00:00Z',
        websiteAvailable: true,
        httpStatus: 500,
        appHealthy: false,
        responseTimeMs: 2100,
        errorFrequencyPerMin: 30,
        cpuUtilizationPct: 42,
        memoryUtilizationPct: 96,
        serviceAvailable: false,
        logErrorSummary: 'OOM maxmemory exceeded',
      },
      postHealth: {
        capturedAt: '2026-12-03T12:00:19Z',
        websiteAvailable: true,
        httpStatus: 200,
        appHealthy: true,
        responseTimeMs: 95,
        errorFrequencyPerMin: 0,
        cpuUtilizationPct: 24,
        memoryUtilizationPct: 44,
        serviceAvailable: true,
        logErrorSummary: null,
      },
    });
    assert.equal(verified.verification.outcome, 'SUCCESSFUL');

    // Duplicate upsert must NOT overwrite locked historical outcome
    const dup = agent.recordIncidentInMemory({
      incidentId: 'INC-FB-01',
      mode: 'DEMO',
      projectId: 'default',
      incidentTimestamp: '2026-12-03T12:00:00Z',
      serviceIdentifier: 'api-cache-layer',
      incidentType: 'Redis Memory Saturation',
      errorCategory: 'API',
      errorSeverity: 'HIGH',
      errorLogs: 'Duplicate ingest',
      recoveryOutcome: 'PENDING',
    });
    assert.equal(dup.created, false);
    assert.equal(dup.record.recoveryOutcome, 'SUCCESSFUL');

    // Future similar incident immediately retrieves the learned verified recovery
    agent.recordIncidentInMemory({
      incidentId: 'INC-FB-02',
      mode: 'DEMO',
      projectId: 'default',
      incidentTimestamp: '2026-12-04T09:00:00Z',
      serviceIdentifier: 'api-cache-layer',
      incidentType: 'Redis Memory Saturation',
      errorCategory: 'API',
      errorSeverity: 'HIGH',
      cpuUsage: 40,
      memoryUsage: 95,
      errorLogs: 'OOM command not allowed when used memory > maxmemory on api-cache-layer',
      identifiedRootCause: 'Session key growth exhausting Redis memory',
      rootCauseConfidence: 88,
    });

    const futureRec = await agent.analyzeIncidentForHawkeye({
      incidentId: 'INC-FB-02',
      mode: 'DEMO',
      projectId: 'default',
    });
    assert.equal(futureRec.recommendedRecovery, 'Evict stale session keys and enforce TTL policy');

    // Verify SQLite backup creation works cleanly inside confined directory
    const backupMeta = await agent.createBackup('tester', 'admin', 'DEMO', 'default');
    assert.ok(backupMeta.fileName.startsWith('sentinel_memory_'));
    assert.ok(backupMeta.sizeBytes > 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Scenario E: Disabling Learning Agent stops recommendations while preserving SQLite memory and project isolation', async () => {
  const { agent, db, tmpDir } = createIsolatedAgent();
  try {
    agent.recordIncidentInMemory({
      incidentId: 'INC-DIS-01',
      mode: 'LIVE',
      projectId: 'proj-one',
      incidentTimestamp: '2026-12-01T10:00:00Z',
      serviceIdentifier: 'billing-api',
      incidentType: 'Gateway Timeout',
      errorCategory: 'API',
      errorSeverity: 'HIGH',
      cpuUsage: 55,
      memoryUsage: 60,
      errorLogs: '504 Gateway Timeout calling upstream payment processor',
      identifiedRootCause: 'Upstream payment timeout without circuit breaker',
      rootCauseConfidence: 85,
    });

    agent.recordIncidentInMemory({
      incidentId: 'INC-DIS-02',
      mode: 'LIVE',
      projectId: 'proj-one',
      incidentTimestamp: '2026-12-02T10:00:00Z',
      serviceIdentifier: 'billing-api',
      incidentType: 'Gateway Timeout',
      errorCategory: 'API',
      errorSeverity: 'HIGH',
      cpuUsage: 56,
      memoryUsage: 61,
      errorLogs: '504 Gateway Timeout calling upstream payment processor',
      identifiedRootCause: 'Upstream payment timeout',
      rootCauseConfidence: 84,
    });

    // Disable Learning Agent
    const cfg = agent.setEnabled(false, 'admin@sentinel', 'admin', 'LIVE', 'proj-one');
    assert.equal(cfg.enabled, false);
    assert.equal(agent.isEnabled(), false);

    // Recommendation generation must be paused
    const rec = await agent.analyzeIncidentForHawkeye({
      incidentId: 'INC-DIS-02',
      mode: 'LIVE',
      projectId: 'proj-one',
    });
    assert.equal(rec.learningEnabled, false);
    assert.equal(rec.recommendedRecovery, null);
    assert.equal(rec.similarIncidentsCount, 0);
    assert.ok(rec.disabledNotice && rec.disabledNotice.includes('disabled'));

    // Historical SQLite records must still be preserved!
    const preserved = db.listIncidentMemory('LIVE', 'proj-one', 50);
    assert.equal(preserved.length, 2);

    // Project isolation: another project cannot see proj-one incidents
    const otherProj = db.listIncidentMemory('LIVE', 'proj-two', 50);
    assert.equal(otherProj.length, 0);

    // Dashboard reports Disabled status honestly with preserved metrics
    const dash = agent.getDashboardSnapshot('LIVE', 'proj-one');
    assert.equal(dash.status, 'Disabled');
    assert.equal(dash.enabled, false);
    assert.equal(dash.metrics.totalHistoricalIncidents, 2);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
