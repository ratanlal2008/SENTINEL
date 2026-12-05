import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  extractDiagnosticTextFromZip,
  parseAndroidDiagnostics,
  parseWebDiagnostics,
  redactDiagnosticText,
} from './applicationDebuggerParser.ts';
import { computeRealTimeErrorPredictions } from './errorPredictionEngine.ts';
import type { DebuggerSessionRecord, Incident } from '../../shared/types.ts';

/**
 * Builds a valid real ZIP archive buffer (DEFLATE method 8) in memory for unit testing.
 */
function buildTestZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const compressed = zlib.deflateRawSync(entry.data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header sig
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt32LE(0, 14); // crc32 (unused by reader)
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

test('redactDiagnosticText strips PII, tokens, IMEI, emails, and IP addresses', () => {
  const raw = [
    'User alice@example.com connected from 192.168.1.44',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.abcdefgh123456',
    'imei=358240051111110 ro.serialno=R58M90ABCDE',
  ].join('\n');

  const res = redactDiagnosticText(raw);
  assert.ok(res.redactionCount >= 4);
  assert.ok(!res.redactedText.includes('alice@example.com'));
  assert.ok(!res.redactedText.includes('192.168.1.44'));
  assert.ok(!res.redactedText.includes('358240051111110'));
  assert.ok(!res.redactedText.includes('eyJhbGciOiJIUzI1NiJ9'));
});

test('extractDiagnosticTextFromZip safely extracts Android bug reports and blocks zip-slip paths', () => {
  const bugReportTxt = [
    '[ro.product.model]: [CPH2449]',
    '[ro.product.manufacturer]: [OPPO]',
    '[ro.build.version.release]: [14]',
    '[ro.build.version.sdk]: [34]',
    '05-12 14:21:08.112 18422 18422 E AndroidRuntime: FATAL EXCEPTION: main',
    '05-12 14:21:08.112 18422 18422 E AndroidRuntime: Process: com.shopflow.mobile, PID: 18422',
    '05-12 14:21:08.112 18422 18422 E AndroidRuntime: java.lang.NullPointerException: Attempt to invoke virtual method on null object reference',
    '05-12 14:21:08.112 18422 18422 E AndroidRuntime:     at com.shopflow.mobile.CheckoutActivity.onResume(CheckoutActivity.kt:114)',
  ].join('\n');

  const anrTrace = [
    '05-12 14:22:01.004  1210  1299 E ActivityManager: ANR in com.shopflow.mobile (com.shopflow.mobile/.CheckoutActivity)',
    'Reason: Input dispatching timed out (Waiting to send non-key event because the touched window has not finished processing)',
  ].join('\n');

  const zipBuf = buildTestZip([
    { name: 'bugreport-cph2449.txt', data: Buffer.from(bugReportTxt, 'utf8') },
    { name: 'FS/data/anr/anr_2026-05-12', data: Buffer.from(anrTrace, 'utf8') },
    { name: '../../etc/passwd', data: Buffer.from('root:x:0:0:', 'utf8') },
    { name: 'screenshot.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0]) },
  ]);

  const extracted = extractDiagnosticTextFromZip(zipBuf, 'ANDROID');
  assert.equal(extracted.files.length, 2);
  assert.equal(extracted.skippedEntriesCount, 2);
  assert.ok(extracted.warnings.some((w) => w.includes('Blocked unsafe archive path')));

  const parsed = parseAndroidDiagnostics(
    [
      {
        name: 'bugreport-oppo.zip',
        content: zipBuf.toString('base64'),
        encoding: 'base64',
        sizeBytes: zipBuf.length,
      },
    ],
    { packageName: 'com.shopflow.mobile' }
  );

  assert.equal(parsed.summary.deviceModel, 'CPH2449');
  assert.equal(parsed.summary.manufacturer, 'OPPO');
  assert.equal(parsed.summary.androidVersion, '14');
  assert.equal(parsed.summary.sdkLevel, '34');
  assert.equal(parsed.summary.fatalCrashCount, 1);
  assert.equal(parsed.summary.anrCount, 1);
  assert.ok(parsed.summary.detectedPackages.includes('com.shopflow.mobile'));
  assert.ok(parsed.errors.some((e) => e.exceptionType === 'NullPointerException'));
  assert.ok(parsed.errors.some((e) => e.category === 'ANR (Application Not Responding)'));
});

test('parseWebDiagnostics parses LOG, JSON, CSV, XML, and ZIP inputs cleanly', () => {
  const jsonLog = JSON.stringify([
    {
      timestamp: '2026-12-05T10:00:00Z',
      level: 'ERROR',
      service: 'checkout-api',
      status: 502,
      message: 'Upstream gateway returned 502 Bad Gateway for user dev@example.com',
    },
  ]);

  const csvLog = [
    'timestamp,level,service,message',
    '2026-12-05T10:01:00Z,ERROR,web-ui,Uncaught TypeError: Cannot read properties of undefined (reading "cart")',
  ].join('\n');

  const xmlLog = `<errors><error type="DatabaseConnectionError"><message>ECONNREFUSED 10.0.0.14:5432 connection pool exhausted</message></error></errors>`;

  const pasted = [
    '2026-12-05T10:02:11Z ERROR ReferenceError: checkoutConfig is not defined',
    '    at renderCheckout (src/pages/Checkout.tsx:88:14)',
    '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
  ].join('\n');

  const res = parseWebDiagnostics(
    [
      { name: 'gateway.json', content: jsonLog, encoding: 'utf8' },
      { name: 'console.csv', content: csvLog, encoding: 'utf8' },
      { name: 'db.xml', content: xmlLog, encoding: 'utf8' },
    ],
    pasted
  );

  assert.ok(res.errors.length >= 4);
  assert.ok(res.summary.formatsDetected.includes('JSON'));
  assert.ok(res.summary.formatsDetected.includes('CSV'));
  assert.ok(res.summary.formatsDetected.includes('XML'));
  assert.ok(res.summary.redactionCount >= 1);
  assert.ok(res.errors.some((e) => e.category === 'Database / Storage'));
  assert.ok(res.errors.some((e) => e.category === 'Browser Console / Runtime'));
});

test('computeRealTimeErrorPredictions stays honest on empty LIVE data and computes real forecasts from observed history', () => {
  const empty = computeRealTimeErrorPredictions({
    mode: 'LIVE',
    incidents: [],
    logs: [],
    memoryRecords: [],
    effectivenessRecords: [],
    debuggerSessions: [],
    websiteScans: [],
  });
  assert.equal(empty.overallRiskLevel, 'BASELINE');
  assert.equal(empty.riskScore, 0);
  assert.equal(empty.predictions.length, 0);

  const mockIncident: Incident = {
    id: 'INC-9001',
    mode: 'LIVE',
    fingerprint: 'fp-db-pool',
    title: 'Database Connection Pool Exhausted',
    errorType: 'DatabasePoolExhausted',
    errorMessage: 'Too many connections to PostgreSQL primary',
    service: 'Database',
    severity: 'CRITICAL',
    status: 'NEW',
    occurrenceCount: 6,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    logIds: ['log-1'],
    stackTrace: null,
    requestIds: [],
    rca: null,
    debugging: null,
    repairId: null,
    similarHistoricalFixes: [],
    agentRuns: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const mockAndroidSession: DebuggerSessionRecord = {
    id: 'dbg_android_1',
    mode: 'LIVE',
    platform: 'ANDROID',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'COMPLETED',
    targetLabel: 'com.shopflow.mobile',
    websiteUrl: null,
    websiteReport: null,
    androidMetadata: { packageName: 'com.shopflow.mobile' },
    files: [],
    androidSummary: {
      deviceModel: 'Pixel 8',
      manufacturer: 'Google',
      androidVersion: '14',
      sdkLevel: '34',
      buildFingerprint: null,
      detectedPackages: ['com.shopflow.mobile'],
      extractedFiles: ['bugreport.txt'],
      skippedEntriesCount: 0,
      totalLogLinesScanned: 420,
      fatalCrashCount: 1,
      anrCount: 2,
      oomCount: 1,
      nativeCrashCount: 0,
      networkOrPermissionErrorCount: 0,
      redactionCount: 3,
      redactedCategories: ['email'],
    },
    webSummary: null,
    errors: [],
    rca: {
      summary: 'Summary',
      primaryRootCause: 'Main thread I/O + OOM',
      severity: 'CRITICAL',
      confidenceScore: 88,
      affectedComponent: 'com.shopflow.mobile',
      evidenceLines: [],
      likelyFailureChain: [],
      stepByStepFix: [],
      codeOrConfigRecommendation: '',
      verificationChecklist: [],
      privacyAndScopeNote: '',
      modelUsed: 'deterministic',
      analyzedAt: new Date().toISOString(),
    },
    linkedIncidentIds: ['INC-9001'],
    learningRecommendation: null,
    redactionCount: 3,
    redactedCategories: ['email'],
  };

  const active = computeRealTimeErrorPredictions({
    mode: 'LIVE',
    incidents: [mockIncident],
    logs: [],
    memoryRecords: [],
    effectivenessRecords: [],
    debuggerSessions: [mockAndroidSession],
    websiteScans: [],
  });

  assert.equal(active.overallRiskLevel, 'CRITICAL');
  assert.ok(active.riskScore >= 60);
  assert.ok(active.predictions.length >= 3);
  assert.ok(active.predictions.some((p) => p.platform === 'ANDROID' && p.predictedErrorType.includes('ANR')));
  assert.ok(active.predictions.some((p) => p.platform === 'ANDROID' && p.predictedErrorType.includes('OutOfMemory')));
  assert.ok(active.predictions.some((p) => p.platform === 'WEB' && p.predictedErrorType === 'DatabasePoolExhausted'));
});
