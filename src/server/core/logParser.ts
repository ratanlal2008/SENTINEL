import crypto from 'node:crypto';
import type { ComponentCategory, NormalizedLog, OperatingMode, Severity } from '../../shared/types.ts';
import { redactSensitiveData } from './redaction.ts';

export interface ParsedLogDraft {
  timestamp: string;
  level: Severity;
  errorType: string;
  service: ComponentCategory;
  source: string;
  message: string;
  rawRedacted: string;
  redactionCount: number;
  requestId: string | null;
  httpStatus: number | null;
  stackTrace: string | null;
  fingerprint: string;
}

export function detectHttpStatus(text: string): number | null {
  const match = text.match(/\b(?:HTTP[/\s\d.]*|status(?:Code)?[=:\s]+)(400|401|403|404|408|429|500|502|503|504)\b/i);
  if (match) return Number(match[1]);
  const fallback = text.match(/\b(400|401|403|404|429|500|502|503|504)\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)/i);
  if (fallback) return Number(fallback[1]);
  return null;
}

export function classifyErrorType(text: string, httpStatus: number | null): string {
  const lower = text.toLowerCase();
  if (lower.includes('econnrefused') || lower.includes('connection pool') || lower.includes('deadlock') || lower.includes('postgres') || lower.includes('mysql') || lower.includes('mongodb') || lower.includes('firestore') || lower.includes('sqlstate') || lower.includes('prisma')) {
    return 'Database Connection Failure';
  }
  if (lower.includes('out of memory') || lower.includes('heap out of memory') || lower.includes('oom') || lower.includes('memory leak') || lower.includes('cpu throttling')) {
    return 'Memory / CPU Resource Exhaustion';
  }
  if (lower.includes('jwt') || lower.includes('unauthorized') || lower.includes('invalid token') || lower.includes('oauth') || lower.includes('csrf') || httpStatus === 401 || httpStatus === 403) {
    return httpStatus === 403 ? 'HTTP 403 Forbidden / Auth Error' : 'Authentication Failure';
  }
  if (lower.includes('etimedout') || lower.includes('timeout') || lower.includes('timed out') || httpStatus === 504 || httpStatus === 408) {
    return 'Request Timeout';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests') || httpStatus === 429) {
    return 'HTTP 429 Rate Limit Exceeded';
  }
  if (lower.includes('typeerror') || lower.includes('referenceerror') || lower.includes('syntaxerror') || lower.includes('cannot read properties of') || lower.includes('undefined is not')) {
    return 'JavaScript Runtime Exception';
  }
  if (lower.includes('deploy') || lower.includes('missing env') || lower.includes('environment variable') || lower.includes('module not found') || lower.includes('cannot find module')) {
    return 'Deployment / Configuration Error';
  }
  if (lower.includes('enotfound') || lower.includes('econnreset') || lower.includes('socket hang up') || lower.includes('dns')) {
    return 'Network Failure';
  }
  if (lower.includes('sigkill') || lower.includes('segfault') || lower.includes('uncaughtexception') || lower.includes('process exited') || lower.includes('crashloop')) {
    return 'Server Crash';
  }
  if (httpStatus && httpStatus >= 500) {
    return `HTTP ${httpStatus} Server Error`;
  }
  if (httpStatus === 404) {
    return 'HTTP 404 Not Found';
  }
  if (httpStatus === 400) {
    return 'HTTP 400 Bad Request';
  }
  if (lower.includes('api') || lower.includes('fetch failed') || lower.includes('webhook') || lower.includes('upstream')) {
    return 'API Failure';
  }
  return 'Application Runtime Error';
}

export function classifyServiceComponent(text: string, hint?: string): ComponentCategory {
  const combined = `${hint ?? ''} ${text}`.toLowerCase();
  if (combined.includes('postgres') || combined.includes('mysql') || combined.includes('mongo') || combined.includes('redis') || combined.includes('database') || combined.includes('db-pool') || combined.includes('sql') || combined.includes('firestore')) {
    return 'Database';
  }
  if (combined.includes('auth') || combined.includes('oauth') || combined.includes('jwt') || combined.includes('session') || combined.includes('login') || combined.includes('rbac') || combined.includes('sso')) {
    return 'Authentication';
  }
  if (combined.includes('react') || combined.includes('browser') || combined.includes('window.') || combined.includes('hydration') || combined.includes('frontend') || combined.includes('ui-web') || combined.includes('chunkloaderror') || combined.includes('.tsx')) {
    return 'Frontend';
  }
  if (combined.includes('nginx') || combined.includes('kubernetes') || combined.includes('pod') || combined.includes('oom') || combined.includes('heap') || combined.includes('cpu') || combined.includes('worker') || combined.includes('server') || combined.includes('container')) {
    return 'Server';
  }
  if (combined.includes('/api/') || combined.includes('graphql') || combined.includes('webhook') || combined.includes('gateway') || combined.includes('upstream') || combined.includes('endpoint') || combined.includes('rest')) {
    return 'API';
  }
  return 'Backend';
}

export function classifySeverity(text: string, errorType: string, httpStatus: number | null, explicitLevel?: string): Severity {
  const lower = `${explicitLevel ?? ''} ${text}`.toLowerCase();
  if (
    lower.includes('fatal') ||
    lower.includes('critical') ||
    lower.includes('crash') ||
    lower.includes('oom') ||
    lower.includes('heap out of memory') ||
    errorType === 'Server Crash' ||
    errorType === 'Database Connection Failure' ||
    errorType === 'Memory / CPU Resource Exhaustion' ||
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 503
  ) {
    return 'CRITICAL';
  }
  if (
    lower.includes('error') ||
    lower.includes('exception') ||
    lower.includes('failed') ||
    errorType === 'Authentication Failure' ||
    errorType === 'Request Timeout' ||
    errorType === 'Deployment / Configuration Error' ||
    errorType === 'JavaScript Runtime Exception' ||
    httpStatus === 504 ||
    httpStatus === 401 ||
    httpStatus === 403
  ) {
    return 'HIGH';
  }
  if (lower.includes('warn') || httpStatus === 429 || httpStatus === 400 || errorType === 'API Failure') {
    return 'MEDIUM';
  }
  if (httpStatus === 404 || lower.includes('notice')) {
    return 'LOW';
  }
  if (lower.includes('info') || lower.includes('debug')) {
    return 'INFORMATIONAL';
  }
  return 'MEDIUM';
}

export function extractRequestId(text: string): string | null {
  const match = text.match(/\b(?:req(?:uest)?[_-]?id|trace[_-]?id|correlation[_-]?id)[=:\s"]+([a-zA-Z0-9_-]{6,64})/i);
  return match ? match[1] : null;
}

export function extractTimestamp(text: string): string {
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\b/);
  if (isoMatch) {
    const parsed = new Date(isoMatch[1]);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

export function computeFingerprint(errorType: string, service: ComponentCategory, message: string): string {
  const normalizedMsg = message
    .toLowerCase()
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '<uuid>')
    .replace(/\b\d+\b/g, '<num>')
    .replace(/\[redacted[^\]]*\]/g, '<redacted>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return crypto
    .createHash('sha256')
    .update(`${errorType}|${service}|${normalizedMsg}`)
    .digest('hex')
    .slice(0, 16);
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function buildDraftFromObject(obj: Record<string, unknown>, source: string): ParsedLogDraft | null {
  const rawMessage =
    String(
      obj.message ??
      obj.error ??
      obj.msg ??
      obj.errorMessage ??
      obj.title ??
      obj.exception ??
      ''
    ).trim();

  const rawStack = obj.stack ?? obj.stackTrace ?? obj.trace ?? null;
  const combinedRaw = [rawMessage, rawStack ? String(rawStack) : ''].filter(Boolean).join('\n');
  if (!combinedRaw) return null;

  const { redactedText, redactionCount } = redactSensitiveData(combinedRaw);
  const redactedMessage = redactSensitiveData(rawMessage || combinedRaw.split('\n')[0]).redactedText;
  const redactedStack = rawStack ? redactSensitiveData(String(rawStack)).redactedText : null;

  const serviceHint = String(obj.service ?? obj.component ?? obj.logger ?? obj.module ?? '');
  const levelHint = String(obj.level ?? obj.severity ?? '');
  const httpStatus = typeof obj.httpStatus === 'number'
    ? obj.httpStatus
    : typeof obj.statusCode === 'number'
      ? obj.statusCode
      : detectHttpStatus(redactedText);

  const errorType = classifyErrorType(redactedText, httpStatus);
  const service = classifyServiceComponent(redactedText, serviceHint);
  const level = classifySeverity(redactedText, errorType, httpStatus, levelHint);
  const timestamp = obj.timestamp ? extractTimestamp(String(obj.timestamp)) : extractTimestamp(redactedText);
  const requestId = obj.requestId
    ? String(obj.requestId)
    : obj.reqId
      ? String(obj.reqId)
      : extractRequestId(redactedText);

  return {
    timestamp,
    level,
    errorType,
    service,
    source,
    message: redactedMessage.slice(0, 600),
    rawRedacted: redactedText.slice(0, 3000),
    redactionCount,
    requestId,
    httpStatus,
    stackTrace: redactedStack ? redactedStack.slice(0, 2500) : null,
    fingerprint: computeFingerprint(errorType, service, redactedMessage),
  };
}

export function parseRawLogs(
  content: string,
  format: 'auto' | 'log' | 'txt' | 'json' | 'jsonl' | 'csv' = 'auto',
  source = 'manual-ingest'
): ParsedLogDraft[] {
  const trimmed = content.trim();
  if (!trimmed) return [];

  const detectedFormat =
    format !== 'auto'
      ? format
      : trimmed.startsWith('[') || trimmed.startsWith('{')
        ? trimmed.includes('\n{') && !trimmed.startsWith('[')
          ? 'jsonl'
          : 'json'
        : trimmed.split('\n')[0].includes(',') && /timestamp|message|level|error|service/i.test(trimmed.split('\n')[0])
          ? 'csv'
          : 'log';

  if (detectedFormat === 'json') {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const items: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { logs?: unknown }).logs)
          ? (parsed as { logs: unknown[] }).logs
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as { events?: unknown }).events)
            ? (parsed as { events: unknown[] }).events
            : [parsed];
      return items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => buildDraftFromObject(item, source))
        .filter((d): d is ParsedLogDraft => d !== null);
    } catch {
      // Fall through to line-based parser
    }
  }

  if (detectedFormat === 'jsonl') {
    const drafts: ParsedLogDraft[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      const clean = line.trim();
      if (!clean) continue;
      try {
        const obj = JSON.parse(clean);
        if (obj && typeof obj === 'object') {
          const draft = buildDraftFromObject(obj as Record<string, unknown>, source);
          if (draft) drafts.push(draft);
          continue;
        }
      } catch {
        // parse as text line
      }
      const lineDrafts = parsePlainTextBlocks(clean, source);
      drafts.push(...lineDrafts);
    }
    return drafts;
  }

  if (detectedFormat === 'csv') {
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return parsePlainTextBlocks(trimmed, source);
    const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
    const drafts: ParsedLogDraft[] = [];
    for (let i = 1; i < lines.length; i++) {
      const values = parseCsvLine(lines[i]);
      const record: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        record[h] = values[idx] ?? '';
      });
      const draft = buildDraftFromObject(record, source);
      if (draft) drafts.push(draft);
    }
    return drafts;
  }

  return parsePlainTextBlocks(trimmed, source);
}

function parsePlainTextBlocks(text: string, source: string): ParsedLogDraft[] {
  const lines = text.split(/\r?\n/);
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (!line.trim()) {
      if (current.length > 0) {
        blocks.push(current.join('\n'));
        current = [];
      }
      continue;
    }

    const isStackContinuation =
      /^\s+at\s+/.test(line) ||
      /^\s+Caused by:/.test(line) ||
      /^\s+\.\.\.\s+\d+\s+more/.test(line) ||
      /^\s+File\s+"/.test(line);

    const startsNewEntry =
      !isStackContinuation &&
      current.length > 0 &&
      (/^(\d{4}-\d{2}-\d{2}|\[?(?:ERROR|WARN|CRITICAL|FATAL|INFO|DEBUG)\]?)/i.test(line.trim()));

    if (startsNewEntry) {
      blocks.push(current.join('\n'));
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    blocks.push(current.join('\n'));
  }

  return blocks.map((block) => {
    const { redactedText, redactionCount } = redactSensitiveData(block);
    const blockLines = redactedText.split('\n');
    const firstLine = blockLines[0].trim();
    const stackLines = blockLines.slice(1).filter((l) => l.trim().length > 0);
    const stackTrace = stackLines.length > 0 ? stackLines.join('\n') : null;
    const httpStatus = detectHttpStatus(redactedText);
    const errorType = classifyErrorType(redactedText, httpStatus);
    const service = classifyServiceComponent(redactedText);
    const level = classifySeverity(redactedText, errorType, httpStatus);
    const timestamp = extractTimestamp(firstLine);
    const requestId = extractRequestId(redactedText);

    return {
      timestamp,
      level,
      errorType,
      service,
      source,
      message: firstLine.slice(0, 600),
      rawRedacted: redactedText.slice(0, 3000),
      redactionCount,
      requestId,
      httpStatus,
      stackTrace: stackTrace ? stackTrace.slice(0, 2500) : null,
      fingerprint: computeFingerprint(errorType, service, firstLine),
    };
  });
}

export function normalizeLogDraftToRecord(
  draft: ParsedLogDraft,
  id: string,
  incidentId: string,
  mode: OperatingMode
): NormalizedLog {
  return {
    id,
    mode,
    timestamp: draft.timestamp,
    level: draft.level,
    errorType: draft.errorType,
    service: draft.service,
    source: draft.source,
    message: draft.message,
    rawRedacted: draft.rawRedacted,
    redactionCount: draft.redactionCount,
    requestId: draft.requestId,
    httpStatus: draft.httpStatus,
    stackTrace: draft.stackTrace,
    fingerprint: draft.fingerprint,
    incidentId,
    duplicateCount: 1,
  };
}
