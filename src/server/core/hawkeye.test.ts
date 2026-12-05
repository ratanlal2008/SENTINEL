import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  getHawkeyeConfig,
  getHawkeyeStatus,
  isHawkeyeEnabled,
  runHawkeyeIncidentWorkflow,
  setHawkeyeEnabled,
  updateHawkeyeConfig,
} from '../agents/hawkeyeOrchestrator.ts';
import {
  deleteAuthorizedWebsite,
  registerAuthorizedWebsite,
  runWebsiteUrlInvestigation,
  updateAuthorizedWebsite,
  verifyAuthorizedWebsiteOwnership,
} from '../agents/websiteInvestigationOrchestrator.ts';
import { sentinelStore } from '../store/sentinelStore.ts';

test('HAWKEYE real enable/disable toggle blocks execution when disabled and restores ready state when re-enabled', async () => {
  const prevConfig = { ...getHawkeyeConfig() };
  try {
    const disabledStatus = setHawkeyeEnabled({
      enabled: false,
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'DEMO',
      cancelActive: true,
    });
    assert.equal(disabledStatus.enabled, false);
    assert.equal(disabledStatus.runtimeStatus, 'DISABLED');
    assert.equal(isHawkeyeEnabled(), false);

    const demoIncident = sentinelStore.getState().incidents.find((i) => i.mode === 'DEMO');
    assert.ok(demoIncident, 'Expected seeded DEMO incident');

    await assert.rejects(
      () =>
        runHawkeyeIncidentWorkflow({
          incidentId: demoIncident.id,
          actor: 'test-admin@sentinel',
          triggerSource: 'HAWKEYE_WORKSPACE',
        }),
      /HAWKEYE is currently disabled/i
    );

    // Viewer role is blocked from toggling
    assert.throws(
      () =>
        setHawkeyeEnabled({
          enabled: true,
          actor: 'viewer@sentinel',
          role: 'viewer',
          mode: 'DEMO',
        }),
      /Authorization denied/i
    );

    const enabledStatus = setHawkeyeEnabled({
      enabled: true,
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'DEMO',
      cancelActive: false,
    });
    assert.equal(enabledStatus.enabled, true);
    assert.equal(enabledStatus.runtimeStatus, 'IDLE');
    assert.equal(isHawkeyeEnabled(), true);
  } finally {
    updateHawkeyeConfig({
      patch: prevConfig,
      actor: 'test-cleanup',
      role: 'admin',
      mode: 'DEMO',
    });
  }
});

test('HAWKEYE configuration validates and persists numeric bounds and repair operation policies', () => {
  const prevConfig = { ...getHawkeyeConfig() };
  try {
    const updated = updateHawkeyeConfig({
      patch: {
        maxRepairAttempts: 4,
        repairTimeoutSec: 90,
        autoRollbackOnFailure: true,
        autoInvestigateIncidents: false,
        allowedRepairOperations: ['RESTART_SERVICE', 'TRIGGER_RECOVERY_WEBHOOK'],
      },
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'DEMO',
    });

    assert.equal(updated.config.maxRepairAttempts, 4);
    assert.equal(updated.config.repairTimeoutSec, 90);
    assert.equal(updated.config.autoRollbackOnFailure, true);
    assert.equal(updated.config.autoInvestigateIncidents, false);
    assert.deepEqual(updated.config.allowedRepairOperations, ['RESTART_SERVICE', 'TRIGGER_RECOVERY_WEBHOOK']);

    // Out-of-range inputs are safely clamped by backend
    const clamped = updateHawkeyeConfig({
      patch: {
        maxRepairAttempts: 99,
        repairTimeoutSec: 2,
      },
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'DEMO',
    });
    assert.equal(clamped.config.maxRepairAttempts, 5);
    assert.equal(clamped.config.repairTimeoutSec, 10);
  } finally {
    updateHawkeyeConfig({
      patch: prevConfig,
      actor: 'test-cleanup',
      role: 'admin',
      mode: 'DEMO',
    });
  }
});

test('HAWKEYE end-to-end crash recovery executes when enabled, pauses when disabled, and handles failed recovery safely', async () => {
  const prevConfig = { ...getHawkeyeConfig() };
  let mode: 'CRASH_RECOVERABLE' | 'CRASH_STUBBORN' | 'HEALTHY' = 'CRASH_RECOVERABLE';
  let verificationToken = '';
  let recoveryCalls = 0;

  const server = http.createServer((req, res) => {
    const urlPath = req.url || '/';
    if (urlPath === '/.well-known/sentinel-verify.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' });
      res.end(verificationToken);
      return;
    }
    if (urlPath === '/_sentinel/recover' && req.method === 'POST') {
      recoveryCalls += 1;
      if (mode === 'CRASH_RECOVERABLE') {
        mode = 'HEALTHY';
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ok: true, action: 'service_restarted' }));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ok: false, error: 'Upstream database unreachable' }));
      }
      return;
    }
    if (urlPath === '/_sentinel/rollback' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ ok: true, rolledBack: true }));
      return;
    }
    if (mode === 'HEALTHY') {
      res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' });
      res.end('<html><head><title>Healthy App</title></head><body><h1>All systems operational</h1></body></html>');
    } else {
      res.writeHead(503, { 'Content-Type': 'text/html', Connection: 'close' });
      res.end('<html><head><title>503 Service Unavailable</title></head><body><h1>503 Service Unavailable</h1></body></html>');
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  server.unref();
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/`;
  let siteId: string | null = null;
  const createdScanIds: string[] = [];
  const createdIncidentIds: string[] = [];
  const createdExecIds: string[] = [];

  try {
    for (const leftover of sentinelStore.getState().authorizedWebsites.filter((w) => w.hostname === '127.0.0.1')) {
      deleteAuthorizedWebsite(leftover.id, 'test-cleanup');
    }

    updateHawkeyeConfig({
      patch: {
        enabled: true,
        autoRepairAuthorizedWebsites: true,
        maxRepairAttempts: 2,
        repairTimeoutSec: 15,
        autoRollbackOnFailure: true,
        allowedRepairOperations: ['TRIGGER_RECOVERY_WEBHOOK', 'RESTART_SERVICE'],
      },
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'LIVE',
    });

    const registered = registerAuthorizedWebsite({
      url: baseUrl,
      mode: 'LIVE',
      verificationMethod: 'HTTP_WELL_KNOWN',
      targetInfrastructure: 'Local Test Service',
      recoveryEndpointUrl: `http://127.0.0.1:${port}/_sentinel/recover`,
      rollbackEndpointUrl: `http://127.0.0.1:${port}/_sentinel/rollback`,
      allowedOperations: ['TRIGGER_RECOVERY_WEBHOOK', 'RESTART_SERVICE'],
      autoRepairEnabled: false,
      actor: 'test-admin@sentinel',
      allowPrivateForTest: true,
    });
    siteId = registered.id;
    verificationToken = registered.verificationToken;

    // 1. Verify ownership via real HTTP well-known token check
    const verification = await verifyAuthorizedWebsiteOwnership(siteId, 'test-admin@sentinel', {
      allowPrivateForTest: true,
    });
    assert.equal(verification.verified, true);
    updateAuthorizedWebsite(siteId, { autoRepairEnabled: true }, 'test-admin@sentinel');

    const beforeMetrics = getHawkeyeStatus('LIVE').metrics;

    // 2. Run investigation while HAWKEYE is ENABLED -> should auto-repair and recover
    const recoveredReport = await runWebsiteUrlInvestigation({
      url: baseUrl,
      mode: 'LIVE',
      actor: 'test-admin@sentinel',
      allowPrivateForTest: true,
    });
    createdScanIds.push(recoveredReport.scanId);
    if (recoveredReport.incidentId) createdIncidentIds.push(recoveredReport.incidentId);
    if (recoveredReport.hawkeyeExecutionId) createdExecIds.push(recoveredReport.hawkeyeExecutionId);

    assert.equal(recoveredReport.autoRepairExecution.executed, true);
    assert.equal(recoveredReport.autoRepairExecution.repairStatus, 'SUCCEEDED');
    assert.equal(recoveredReport.overallStatus, 'Repaired');
    assert.ok(recoveredReport.hawkeyeExecutionId, 'Expected hawkeyeExecutionId on report');
    assert.ok(recoveryCalls >= 1);

    const afterSuccess = getHawkeyeStatus('LIVE');
    assert.ok(afterSuccess.metrics.totalIncidentsAnalyzed >= beforeMetrics.totalIncidentsAnalyzed + 1);
    assert.ok(afterSuccess.metrics.successfulRepairs >= beforeMetrics.successfulRepairs + 1);
    const successExec = afterSuccess.history.find((h) => h.executionId === recoveredReport.hawkeyeExecutionId);
    assert.ok(successExec);
    assert.equal(successExec.overallStatus, 'COMPLETED');
    assert.equal(successExec.stages.recoveryVerification.status, 'SUCCESSFUL');

    // 3. Disable HAWKEYE and crash the server again -> diagnostics still run, auto-repair MUST NOT execute
    mode = 'CRASH_RECOVERABLE';
    const callsBeforeDisable = recoveryCalls;
    setHawkeyeEnabled({
      enabled: false,
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'LIVE',
      cancelActive: true,
    });

    const disabledReport = await runWebsiteUrlInvestigation({
      url: baseUrl,
      mode: 'LIVE',
      actor: 'test-admin@sentinel',
      allowPrivateForTest: true,
    });
    createdScanIds.push(disabledReport.scanId);
    if (disabledReport.incidentId) createdIncidentIds.push(disabledReport.incidentId);
    if (disabledReport.hawkeyeExecutionId) createdExecIds.push(disabledReport.hawkeyeExecutionId);

    assert.equal(disabledReport.crashReport.isCrashDetected, true);
    assert.equal(disabledReport.autoRepairExecution.executed, false);
    assert.equal(recoveryCalls, callsBeforeDisable, 'Recovery endpoint must not be called when HAWKEYE is disabled');
    assert.match(disabledReport.autoRepairExecution.skippedReason ?? '', /HAWKEYE is (currently )?disabled/i);

    // 4. Re-enable HAWKEYE and trigger a stubborn failure -> records FAILED + rollbackRecommended
    setHawkeyeEnabled({
      enabled: true,
      actor: 'test-admin@sentinel',
      role: 'admin',
      mode: 'LIVE',
      cancelActive: false,
    });
    mode = 'CRASH_STUBBORN';
    const beforeFailMetrics = getHawkeyeStatus('LIVE').metrics;

    const failedReport = await runWebsiteUrlInvestigation({
      url: baseUrl,
      mode: 'LIVE',
      actor: 'test-admin@sentinel',
      allowPrivateForTest: true,
    });
    createdScanIds.push(failedReport.scanId);
    if (failedReport.incidentId) createdIncidentIds.push(failedReport.incidentId);
    if (failedReport.hawkeyeExecutionId) createdExecIds.push(failedReport.hawkeyeExecutionId);

    assert.equal(failedReport.autoRepairExecution.executed, true);
    assert.equal(failedReport.autoRepairExecution.repairStatus, 'FAILED');
    const afterFail = getHawkeyeStatus('LIVE');
    assert.ok(afterFail.metrics.failedRepairs >= beforeFailMetrics.failedRepairs + 1);
    const failedExec = afterFail.history.find((h) => h.executionId === failedReport.hawkeyeExecutionId);
    assert.ok(failedExec);
    assert.equal(failedExec.overallStatus, 'FAILED');
    assert.equal(failedExec.rollbackRecommended, true);

    // 5. Disable per-site auto-repair -> HAWKEYE blocks repair safely
    updateAuthorizedWebsite(siteId, { autoRepairEnabled: false }, 'test-admin@sentinel');
    const blockedReport = await runWebsiteUrlInvestigation({
      url: baseUrl,
      mode: 'LIVE',
      actor: 'test-admin@sentinel',
      allowPrivateForTest: true,
    });
    createdScanIds.push(blockedReport.scanId);
    if (blockedReport.incidentId) createdIncidentIds.push(blockedReport.incidentId);
    if (blockedReport.hawkeyeExecutionId) createdExecIds.push(blockedReport.hawkeyeExecutionId);

    assert.equal(blockedReport.autoRepairExecution.executed, false);
  } finally {
    if (siteId) deleteAuthorizedWebsite(siteId, 'test-cleanup');
    const st = sentinelStore.getState();
    st.websiteScans = st.websiteScans.filter((s) => !createdScanIds.includes(s.scanId));
    st.incidents = st.incidents.filter((i) => !createdIncidentIds.includes(i.id));
    st.fixHistory = st.fixHistory.filter((f) => !createdIncidentIds.includes(f.incidentId));
    st.hawkeyeExecutions = st.hawkeyeExecutions.filter((h) => !createdExecIds.includes(h.executionId));
    updateHawkeyeConfig({
      patch: prevConfig,
      actor: 'test-cleanup',
      role: 'admin',
      mode: 'DEMO',
    });
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
