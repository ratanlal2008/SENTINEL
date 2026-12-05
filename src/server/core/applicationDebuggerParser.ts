import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type {
  AndroidAppMetadata,
  AndroidBugReportSummary,
  DebuggerUploadedFileMeta,
  ParsedDiagnosticError,
  Severity,
  WebDiagnosticSummary,
} from '../../shared/types.ts';
import { redactSensitiveData } from './redaction.ts';

export interface UploadedDiagnosticFileInput {
  name: string;
  content: string; // utf8 text or base64 binary (for .zip)
  encoding?: 'utf8' | 'base64';
  sizeBytes?: number;
}

export interface ExtractedZipTextFile {
  entryName: string;
  text: string;
  sizeBytes: number;
}

export interface SafeZipExtractionResult {
  files: ExtractedZipTextFile[];
  skippedEntriesCount: number;
  warnings: string[];
}

const MAX_ZIP_FILES = 35;
const MAX_SINGLE_ENTRY_BYTES = 3 * 1024 * 1024; // 3 MB per extracted diagnostic file
const MAX_TOTAL_EXTRACTED_BYTES = 12 * 1024 * 1024; // 12 MB total text budget per archive
const MAX_COMPRESSION_RATIO = 120;

const SUPPORTED_TEXT_EXTENSIONS = new Set([
  '.log',
  '.txt',
  '.json',
  '.jsonl',
  '.csv',
  '.xml',
  '.trace',
  '.out',
  '.err',
]);

const ANDROID_EXTRA_REDACTION_RULES: Array<{ category: string; regex: RegExp; replacement: string }> = [
  {
    category: 'device_identifier',
    regex: /\b(imei|imsi|meid|iccid|serialno|ro\.serialno|android_id)\s*([:=]\s*["']?)([A-Za-z0-9\-_]{6,})(["']?)/gi,
    replacement: '$1$2[REDACTED_DEVICE_ID]$4',
  },
  {
    category: 'auth_cookie_header',
    regex: /\b(Cookie|Set-Cookie|X-Auth-Token|X-Api-Key|Authorization)\s*:\s*([^\r\n;]{6,})/gi,
    replacement: '$1: [REDACTED_HEADER]',
  },
  {
    category: 'mac_address',
    regex: /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/g,
    replacement: '[REDACTED_MAC]',
  },
  {
    category: 'ip_address',
    regex: /(?<![0-9A-Za-z._-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![0-9A-Za-z._-])/g,
    replacement: '[REDACTED_IP]',
  },
];

export function redactDiagnosticText(input: string): {
  redactedText: string;
  redactionCount: number;
  redactedCategories: string[];
} {
  if (!input) {
    return { redactedText: '', redactionCount: 0, redactedCategories: [] };
  }
  const base = redactSensitiveData(input);
  let text = base.redactedText;
  let count = base.redactionCount;
  const categories = new Set(base.redactedCategories);

  for (const rule of ANDROID_EXTRA_REDACTION_RULES) {
    const matches = text.match(rule.regex);
    if (matches && matches.length > 0) {
      count += matches.length;
      categories.add(rule.category);
      text = text.replace(rule.regex, rule.replacement);
    }
  }

  return {
    redactedText: text,
    redactionCount: count,
    redactedCategories: Array.from(categories),
  };
}

function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx) : '';
}

function isSafeZipEntryPath(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return false;
  if (entryName.startsWith('/') || entryName.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(entryName)) return false;
  const normalized = entryName.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) return false;
  return true;
}

function isSupportedDiagnosticZipEntry(entryName: string, platform: 'WEB' | 'ANDROID'): boolean {
  const lower = entryName.toLowerCase();
  if (lower.endsWith('/')) return false;
  if (lower.includes('__macosx/') || lower.endsWith('.ds_store')) return false;
  const ext = getFileExtension(lower);
  if (SUPPORTED_TEXT_EXTENSIONS.has(ext)) {
    return true;
  }
  if (platform === 'ANDROID') {
    // Android bug reports often store ANR traces and tombstones without extensions
    if (
      lower.includes('/anr/') ||
      lower.includes('anr_') ||
      lower.includes('/tombstones/') ||
      lower.includes('tombstone_') ||
      lower.includes('logcat') ||
      lower.includes('bugreport') ||
      lower.includes('dumpstate') ||
      lower.includes('crash')
    ) {
      // Exclude known binary assets
      if (/\.(png|jpg|jpeg|webp|gif|apk|dex|so|bin|pb|proto|gz|zip|tar|mp4|wav|ogg|db|sqlite)$/.test(lower)) {
        return false;
      }
      return true;
    }
  }
  return false;
}

/**
 * Safely extracts diagnostic text files from a ZIP buffer using pure Node zlib.
 * Protects against zip-slip path traversal, excessive file counts, and zip bombs.
 */
export function extractDiagnosticTextFromZip(
  zipBuffer: Buffer,
  platform: 'WEB' | 'ANDROID'
): SafeZipExtractionResult {
  const warnings: string[] = [];
  const files: ExtractedZipTextFile[] = [];
  let skippedEntriesCount = 0;

  if (zipBuffer.length < 22) {
    throw new Error('Uploaded ZIP archive is too small or corrupted.');
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of buffer
  const minSearchStart = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minSearchStart; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset + centralDirSize > zipBuffer.length) {
    throw new Error('Invalid ZIP archive: Central Directory bounds exceed archive size.');
  }

  let cursor = centralDirOffset;
  let totalExtractedBytes = 0;

  for (let i = 0; i < totalEntries && cursor + 46 <= centralDirOffset + centralDirSize; i++) {
    const sig = zipBuffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) break;

    const compressionMethod = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const entryName = zipBuffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
    cursor = nameStart + nameLen + extraLen + commentLen;

    if (!isSafeZipEntryPath(entryName)) {
      skippedEntriesCount += 1;
      warnings.push(`Blocked unsafe archive path entry: ${entryName.slice(0, 80)}`);
      continue;
    }

    if (!isSupportedDiagnosticZipEntry(entryName, platform)) {
      skippedEntriesCount += 1;
      continue;
    }

    if (files.length >= MAX_ZIP_FILES) {
      skippedEntriesCount += 1;
      continue;
    }

    if (uncompressedSize > MAX_SINGLE_ENTRY_BYTES) {
      skippedEntriesCount += 1;
      warnings.push(`Skipped oversized archive file (${Math.round(uncompressedSize / 1024)}KB): ${entryName}`);
      continue;
    }

    if (compressedSize > 0 && uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO) {
      skippedEntriesCount += 1;
      warnings.push(`Blocked high-ratio compressed entry (zip-bomb protection): ${entryName}`);
      continue;
    }

    if (totalExtractedBytes + uncompressedSize > MAX_TOTAL_EXTRACTED_BYTES) {
      skippedEntriesCount += 1;
      continue;
    }

    if (localHeaderOffset + 30 > zipBuffer.length) {
      skippedEntriesCount += 1;
      continue;
    }
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      skippedEntriesCount += 1;
      continue;
    }

    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > zipBuffer.length) {
      skippedEntriesCount += 1;
      continue;
    }

    const rawSlice = zipBuffer.subarray(dataStart, dataEnd);
    let extracted: Buffer;
    try {
      if (compressionMethod === 0) {
        extracted = rawSlice;
      } else if (compressionMethod === 8) {
        extracted = zlib.inflateRawSync(rawSlice, {
          maxOutputLength: Math.min(MAX_SINGLE_ENTRY_BYTES, MAX_TOTAL_EXTRACTED_BYTES - totalExtractedBytes),
        });
      } else {
        skippedEntriesCount += 1;
        continue;
      }
    } catch {
      skippedEntriesCount += 1;
      warnings.push(`Skipped unreadable compressed entry: ${entryName}`);
      continue;
    }

    // Basic binary guard: skip if buffer contains many NUL bytes
    let nulCount = 0;
    const probeLen = Math.min(extracted.length, 512);
    for (let k = 0; k < probeLen; k++) {
      if (extracted[k] === 0) nulCount += 1;
    }
    if (nulCount > 4) {
      skippedEntriesCount += 1;
      continue;
    }

    totalExtractedBytes += extracted.length;
    files.push({
      entryName,
      text: extracted.toString('utf8'),
      sizeBytes: extracted.length,
    });
  }

  return { files, skippedEntriesCount, warnings };
}

function makeErrorId(seed: string): string {
  return `err_${crypto.createHash('sha1').update(seed).digest('hex').slice(0, 10)}`;
}

function severityRank(s: Severity): number {
  switch (s) {
    case 'CRITICAL':
      return 5;
    case 'HIGH':
      return 4;
    case 'MEDIUM':
      return 3;
    case 'LOW':
      return 2;
    default:
      return 1;
  }
}

function pushOrDedupeError(map: Map<string, ParsedDiagnosticError>, err: ParsedDiagnosticError): void {
  const sigKey = `${err.category}|${err.exceptionType}|${err.packageName ?? ''}|${err.message
    .replace(/\b\d+\b/g, '#')
    .slice(0, 110)}`;
  const existing = map.get(sigKey);
  if (existing) {
    existing.occurrences += err.occurrences;
    if (severityRank(err.severity) > severityRank(existing.severity)) {
      existing.severity = err.severity;
    }
    if (!existing.stackTrace && err.stackTrace) {
      existing.stackTrace = err.stackTrace;
    }
    if (!existing.timestamp && err.timestamp) {
      existing.timestamp = err.timestamp;
    }
  } else {
    map.set(sigKey, { ...err });
  }
}

// ---------------------------------------------------------------------------
// ANDROID BUG REPORT PARSER
// ---------------------------------------------------------------------------

export interface AndroidParseResult {
  summary: AndroidBugReportSummary;
  files: DebuggerUploadedFileMeta[];
  errors: ParsedDiagnosticError[];
  redactedExcerpts: string[];
}

export function parseAndroidDiagnostics(
  uploadedFiles: UploadedDiagnosticFileInput[],
  metadata?: AndroidAppMetadata | null
): AndroidParseResult {
  const fileMeta: DebuggerUploadedFileMeta[] = [];
  const textSources: Array<{ sourceName: string; text: string }> = [];
  let skippedEntriesCount = 0;

  for (const file of uploadedFiles) {
    const ext = getFileExtension(file.name);
    const rawSize = file.sizeBytes ?? Buffer.byteLength(file.content, file.encoding === 'base64' ? 'base64' : 'utf8');

    if (ext === '.zip') {
      try {
        const buf =
          file.encoding === 'base64'
            ? Buffer.from(file.content, 'base64')
            : Buffer.from(file.content, 'utf8');
        const extracted = extractDiagnosticTextFromZip(buf, 'ANDROID');
        skippedEntriesCount += extracted.skippedEntriesCount;
        for (const item of extracted.files) {
          textSources.push({
            sourceName: `${file.name} -> ${item.entryName}`,
            text: item.text,
          });
        }
        fileMeta.push({
          name: file.name,
          format: 'ZIP',
          sizeBytes: rawSize,
          extractedFilesCount: extracted.files.length,
          status: extracted.files.length > 0 ? 'PARSED' : 'PARTIAL',
          warning: extracted.warnings[0],
        });
      } catch (err) {
        fileMeta.push({
          name: file.name,
          format: 'ZIP',
          sizeBytes: rawSize,
          status: 'SKIPPED',
          warning: err instanceof Error ? err.message : 'Unable to extract ZIP archive.',
        });
      }
    } else {
      const decoded =
        file.encoding === 'base64'
          ? Buffer.from(file.content, 'base64').toString('utf8')
          : file.content;
      textSources.push({ sourceName: file.name, text: decoded });
      fileMeta.push({
        name: file.name,
        format: (ext.replace('.', '') || 'TXT').toUpperCase(),
        sizeBytes: rawSize,
        status: 'PARSED',
      });
    }
  }

  let deviceModel: string | null = metadata?.deviceModel?.trim() || null;
  let manufacturer: string | null = null;
  let androidVersion: string | null = metadata?.androidVersion?.trim() || null;
  let sdkLevel: string | null = null;
  let buildFingerprint: string | null = null;

  const detectedPackages = new Set<string>();
  if (metadata?.packageName?.trim()) {
    detectedPackages.add(metadata.packageName.trim());
  }

  let totalLogLinesScanned = 0;
  let fatalCrashCount = 0;
  let anrCount = 0;
  let oomCount = 0;
  let nativeCrashCount = 0;
  let networkOrPermissionErrorCount = 0;
  let totalRedactions = 0;
  const redactedCategories = new Set<string>();
  const errorMap = new Map<string, ParsedDiagnosticError>();
  const redactedExcerpts: string[] = [];

  for (const src of textSources) {
    const red = redactDiagnosticText(src.text);
    totalRedactions += red.redactionCount;
    for (const c of red.redactedCategories) redactedCategories.add(c);

    const lines = red.redactedText.split(/\r?\n/);
    totalLogLinesScanned += lines.length;

    // Extract device & OS build properties
    for (let i = 0; i < Math.min(lines.length, 4000); i++) {
      const line = lines[i];
      if (!deviceModel) {
        const m =
          line.match(/\[ro\.product\.model\]\s*:\s*\[([^\]]+)\]/) ||
          line.match(/Device Model\s*[:=]\s*(.+)$/i) ||
          line.match(/Build:\s*([^/\s]+)\/([^/\s]+)/);
        if (m) deviceModel = m[1].trim();
      }
      if (!manufacturer) {
        const m =
          line.match(/\[ro\.product\.manufacturer\]\s*:\s*\[([^\]]+)\]/) ||
          line.match(/\[ro\.product\.brand\]\s*:\s*\[([^\]]+)\]/);
        if (m) manufacturer = m[1].trim();
      }
      if (!androidVersion) {
        const m =
          line.match(/\[ro\.build\.version\.release\]\s*:\s*\[([^\]]+)\]/) ||
          line.match(/Android\s+Version\s*[:=]\s*([0-9.]+)/i) ||
          line.match(/Build fingerprint:\s*'[^']+?:([0-9.]+)\//i);
        if (m) androidVersion = m[1].trim();
      }
      if (!sdkLevel) {
        const m =
          line.match(/\[ro\.build\.version\.sdk\]\s*:\s*\[(\d+)\]/) ||
          line.match(/SDK\s*(?:Level|Version)?\s*[:=]\s*(\d{2})/i);
        if (m) sdkLevel = m[1].trim();
      }
      if (!buildFingerprint) {
        const m =
          line.match(/Build fingerprint:\s*'?([^'\r\n]+)'?/i) ||
          line.match(/\[ro\.build\.fingerprint\]\s*:\s*\[([^\]]+)\]/);
        if (m) buildFingerprint = m[1].trim().slice(0, 140);
      }
    }

    // Handle structured JSON Android crash logs cleanly
    if (src.sourceName.toLowerCase().endsWith('.json')) {
      try {
        const parsedJson = JSON.parse(red.redactedText) as unknown;
        const items = Array.isArray(parsedJson)
          ? parsedJson
          : typeof parsedJson === 'object' && parsedJson !== null
            ? Array.isArray((parsedJson as Record<string, unknown>).crashes)
              ? ((parsedJson as Record<string, unknown>).crashes as unknown[])
              : Array.isArray((parsedJson as Record<string, unknown>).errors)
                ? ((parsedJson as Record<string, unknown>).errors as unknown[])
                : [parsedJson]
            : [];
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const pkg = String(obj.packageName ?? obj.package ?? metadata?.packageName ?? '').trim() || null;
          if (pkg) detectedPackages.add(pkg);
          const msg = String(obj.message ?? obj.error ?? obj.reason ?? obj.exception ?? '').trim();
          const exc = String(obj.exceptionType ?? obj.exception ?? obj.type ?? 'AndroidJsonCrash').trim();
          const stack = obj.stackTrace ? String(obj.stackTrace) : null;
          if (msg || stack) {
            fatalCrashCount += 1;
            pushOrDedupeError(errorMap, {
              id: makeErrorId(`${src.sourceName}:${exc}:${msg}`),
              title: `${exc}: ${(msg || 'Android JSON diagnostic error').slice(0, 90)}`,
              category: /OutOfMemory/i.test(exc + msg)
                ? 'Memory / OOM'
                : /ANR/i.test(exc + msg)
                  ? 'ANR (Application Not Responding)'
                  : 'Crash / Fatal Exception',
              severity: 'CRITICAL',
              exceptionType: exc,
              message: msg || exc,
              stackTrace: stack,
              processName: pkg,
              packageName: pkg,
              pid: obj.pid ? String(obj.pid) : null,
              timestamp: obj.timestamp ? String(obj.timestamp) : null,
              sourceFile: src.sourceName,
              lineNumber: null,
              occurrences: 1,
            });
          }
        }
        continue;
      } catch {
        // Fall back to line-by-line scan if malformed JSON
      }
    }

    // Line-by-line Android diagnostic scanner (Logcat, FATAL EXCEPTION, ANR, OOM, Tombstone)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;

      const tsMatch = line.match(/^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3}|\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2})/);
      const timestamp = tsMatch ? tsMatch[1] : null;
      const pidMatch = line.match(/\bPID:\s*(\d+)\b/i) || line.match(/^\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3}\s+(\d+)\s+\d+/);
      const pid = pidMatch ? pidMatch[1] : null;

      // 1. FATAL EXCEPTION / AndroidRuntime
      if (/FATAL EXCEPTION:/i.test(line) || (/AndroidRuntime\s*:/i.test(line) && /Exception|Error/.test(line))) {
        const blockLines = [line];
        let processName: string | null = null;
        let exceptionType = 'AndroidFatalException';
        let message = line.trim();
        let foundPid = pid;

        let j = i + 1;
        while (j < lines.length && j < i + 45) {
          const next = lines[j];
          const isContinuation =
            /AndroidRuntime\s*:/i.test(next) ||
            /^\s*at\s+[\w.$<>]+\(/.test(next) ||
            /Caused by:/i.test(next) ||
            /Process:\s*[\w.]+/.test(next) ||
            /^\s*\.\.\.\s+\d+\s+more/.test(next) ||
            /^[a-zA-Z0-9_.$]+(?:Exception|Error)\s*:/.test(next.trim());
          if (!isContinuation) break;
          blockLines.push(next);

          const procMatch = next.match(/Process:\s*([A-Za-z0-9_.:-]+)(?:,\s*PID:\s*(\d+))?/);
          if (procMatch) {
            processName = procMatch[1];
            if (procMatch[2]) foundPid = procMatch[2];
            detectedPackages.add(procMatch[1].split(':')[0]);
          }
          const excMatch = next.match(/([a-zA-Z0-9_.$]+(?:Exception|Error))(?:\s*:\s*(.+))?$/);
          if (excMatch && exceptionType === 'AndroidFatalException') {
            exceptionType = excMatch[1].split('.').pop() || excMatch[1];
            message = excMatch[2]?.trim() ? `${excMatch[1]}: ${excMatch[2].trim()}` : excMatch[1];
          }
          j += 1;
        }

        const isOom = /OutOfMemoryError/i.test(blockLines.join('\n'));
        if (isOom) oomCount += 1;
        else fatalCrashCount += 1;

        const pkg = processName?.split(':')[0] ?? metadata?.packageName ?? null;
        const stackTrace = blockLines.join('\n').slice(0, 3500);
        if (redactedExcerpts.length < 10) redactedExcerpts.push(stackTrace.slice(0, 1200));

        pushOrDedupeError(errorMap, {
          id: makeErrorId(`${src.sourceName}:${i}:${exceptionType}:${message}`),
          title: `${exceptionType}${pkg ? ` in ${pkg}` : ''}`,
          category: isOom ? 'Memory / OOM' : 'Crash / Fatal Exception',
          severity: 'CRITICAL',
          exceptionType,
          message: message.slice(0, 400),
          stackTrace,
          processName,
          packageName: pkg,
          pid: foundPid,
          timestamp,
          sourceFile: src.sourceName,
          lineNumber: i + 1,
          occurrences: 1,
        });

        i = j - 1;
        continue;
      }

      // 2. ANR (Application Not Responding)
      const anrMatch = line.match(/ANR in\s+([A-Za-z0-9_.$]+)(?:\s*\(([^)]+)\))?/i);
      if (anrMatch || /Input dispatching timed out/i.test(line) || (/DALVIK THREADS/i.test(line) && src.sourceName.toLowerCase().includes('anr'))) {
        anrCount += 1;
        const pkg = anrMatch?.[1] ?? metadata?.packageName ?? null;
        if (pkg) detectedPackages.add(pkg);
        const blockLines = [line];
        let reason = anrMatch ? `ANR in ${anrMatch[1]}` : line.trim();
        let j = i + 1;
        while (j < lines.length && j < i + 30) {
          const next = lines[j];
          if (/Reason:\s*(.+)/i.test(next)) {
            const rm = next.match(/Reason:\s*(.+)/i);
            if (rm) reason = rm[1].trim();
            blockLines.push(next);
          } else if (
            /ActivityManager|CPU usage|Load:|"main"|prio=|blocked|waiting|^\s*at\s+/i.test(next)
          ) {
            blockLines.push(next);
          } else if (blockLines.length > 3 && !next.trim()) {
            break;
          }
          j += 1;
        }
        const stackTrace = blockLines.join('\n').slice(0, 3200);
        if (redactedExcerpts.length < 10) redactedExcerpts.push(stackTrace.slice(0, 1000));

        pushOrDedupeError(errorMap, {
          id: makeErrorId(`${src.sourceName}:ANR:${pkg ?? ''}:${reason}`),
          title: `ANR (Application Not Responding)${pkg ? ` in ${pkg}` : ''}`,
          category: 'ANR (Application Not Responding)',
          severity: 'CRITICAL',
          exceptionType: 'ANRTimeout',
          message: reason.slice(0, 400),
          stackTrace,
          processName: pkg,
          packageName: pkg,
          pid,
          timestamp,
          sourceFile: src.sourceName,
          lineNumber: i + 1,
          occurrences: 1,
        });
        i = j - 1;
        continue;
      }

      // 3. Native Crash / Tombstone (SIGSEGV, SIGABRT, SIGBUS)
      const sigMatch = line.match(/Fatal signal\s+(\d+)\s*\((SIG[A-Z]+)\)|signal\s+\d+\s*\((SIG[A-Z]+)\)/i);
      if (sigMatch) {
        nativeCrashCount += 1;
        const signalName = sigMatch[2] || sigMatch[3] || 'SIGSEGV';
        const blockLines = [line];
        let procName: string | null = null;
        let j = i + 1;
        while (j < lines.length && j < i + 25) {
          const next = lines[j];
          if (/>>>\s*([A-Za-z0-9_.:-]+)\s*<<</.test(next)) {
            const pm = next.match(/>>>\s*([A-Za-z0-9_.:-]+)\s*<<</);
            if (pm) {
              procName = pm[1];
              detectedPackages.add(pm[1].split(':')[0]);
            }
          }
          if (/backtrace:|#\d{2}\s+pc\s+|Abort message:|Cmdline:|DEBUG\s*:/i.test(next)) {
            blockLines.push(next);
          } else if (blockLines.length > 4 && !next.trim()) {
            break;
          }
          j += 1;
        }
        const pkg = procName?.split(':')[0] ?? metadata?.packageName ?? null;
        const stackTrace = blockLines.join('\n').slice(0, 3200);
        if (redactedExcerpts.length < 10) redactedExcerpts.push(stackTrace.slice(0, 1000));

        pushOrDedupeError(errorMap, {
          id: makeErrorId(`${src.sourceName}:NATIVE:${signalName}:${pkg ?? ''}`),
          title: `Native Crash (${signalName})${pkg ? ` in ${pkg}` : ''}`,
          category: 'Native Crash / Tombstone',
          severity: 'CRITICAL',
          exceptionType: signalName,
          message: line.trim().slice(0, 400),
          stackTrace,
          processName: procName,
          packageName: pkg,
          pid,
          timestamp,
          sourceFile: src.sourceName,
          lineNumber: i + 1,
          occurrences: 1,
        });
        i = j - 1;
        continue;
      }

      // 4. Standalone OutOfMemory / Low Memory Killer
      if (/OutOfMemoryError|lowmemorykiller|Low on memory|Failed to allocate a \d+ byte allocation/i.test(line)) {
        oomCount += 1;
        const pkgMatch = line.match(/\b([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2,})\b/);
        const pkg = pkgMatch?.[1] ?? metadata?.packageName ?? null;
        if (pkg) detectedPackages.add(pkg);
        pushOrDedupeError(errorMap, {
          id: makeErrorId(`${src.sourceName}:OOM:${pkg ?? ''}:${line.slice(0, 60)}`),
          title: `Out of Memory / Allocation Failure${pkg ? ` (${pkg})` : ''}`,
          category: 'Memory / OOM',
          severity: 'CRITICAL',
          exceptionType: 'OutOfMemoryError',
          message: line.trim().slice(0, 400),
          stackTrace: lines.slice(i, Math.min(lines.length, i + 8)).join('\n'),
          processName: pkg,
          packageName: pkg,
          pid,
          timestamp,
          sourceFile: src.sourceName,
          lineNumber: i + 1,
          occurrences: 1,
        });
        continue;
      }

      // 5. Logcat Error / Network / Permission / SQLite / WebView errors
      const isLogcatError =
        /\sE\s+[A-Za-z0-9_.-]+\s*:/.test(line) ||
        /^E\/[A-Za-z0-9_.-]+/.test(line) ||
        /SSLHandshakeException|UnknownHostException|SocketTimeoutException|Permission Denial|SecurityException|SQLiteException|chromium.*\[ERROR/i.test(
          line
        );

      if (isLogcatError) {
        const isAuthPerm = /Permission Denial|SecurityException|Unauthorized|401|403/i.test(line);
        const isNetwork = /SSLHandshakeException|UnknownHostException|SocketTimeoutException|ConnectException|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED/i.test(
          line
        );
        const isDb = /SQLiteException|SQLiteDatabaseLockedException|Room|Realm/i.test(line);
        if (isAuthPerm || isNetwork) networkOrPermissionErrorCount += 1;

        const excMatch = line.match(/([A-Za-z0-9_]+(?:Exception|Error))/);
        const exceptionType =
          excMatch?.[1] ??
          (isAuthPerm
            ? 'PermissionDenial'
            : isNetwork
              ? 'NetworkFailure'
              : isDb
                ? 'SQLiteError'
                : 'LogcatError');

        const pkgMatch = line.match(/\b([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2,})\b/);
        const pkg = pkgMatch?.[1] ?? metadata?.packageName ?? null;
        if (pkg && !pkg.startsWith('java.') && !pkg.startsWith('android.os.')) {
          detectedPackages.add(pkg);
        }

        const category: ParsedDiagnosticError['category'] = isAuthPerm
          ? 'Authentication / Permission'
          : isNetwork
            ? 'Network / Connectivity'
            : isDb
              ? 'Database / Storage'
              : 'Application Error';

        const severity: Severity =
          isAuthPerm || isDb || /fatal|crash|exception/i.test(line) ? 'HIGH' : 'MEDIUM';

        if (redactedExcerpts.length < 10) redactedExcerpts.push(line.trim().slice(0, 600));

        pushOrDedupeError(errorMap, {
          id: makeErrorId(`${src.sourceName}:LOGCAT:${exceptionType}:${line.slice(0, 70)}`),
          title: `${exceptionType}${pkg ? ` (${pkg})` : ''}`,
          category,
          severity,
          exceptionType,
          message: line.trim().slice(0, 400),
          stackTrace: null,
          processName: pkg,
          packageName: pkg,
          pid,
          timestamp,
          sourceFile: src.sourceName,
          lineNumber: i + 1,
          occurrences: 1,
        });
      }
    }
  }

  // Sort errors: target package matches first, then severity, then occurrences
  const targetPkg = metadata?.packageName?.trim().toLowerCase();
  const errors = Array.from(errorMap.values()).sort((a, b) => {
    if (targetPkg) {
      const aMatch = a.packageName?.toLowerCase().includes(targetPkg) ? 1 : 0;
      const bMatch = b.packageName?.toLowerCase().includes(targetPkg) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    const sevDiff = severityRank(b.severity) - severityRank(a.severity);
    if (sevDiff !== 0) return sevDiff;
    return b.occurrences - a.occurrences;
  });

  return {
    summary: {
      deviceModel,
      manufacturer,
      androidVersion,
      sdkLevel,
      buildFingerprint,
      detectedPackages: Array.from(detectedPackages).slice(0, 12),
      extractedFiles: textSources.map((s) => s.sourceName).slice(0, 20),
      skippedEntriesCount,
      totalLogLinesScanned,
      fatalCrashCount,
      anrCount,
      oomCount,
      nativeCrashCount,
      networkOrPermissionErrorCount,
      redactionCount: totalRedactions,
      redactedCategories: Array.from(redactedCategories),
    },
    files: fileMeta,
    errors: errors.slice(0, 40),
    redactedExcerpts,
  };
}

// ---------------------------------------------------------------------------
// WEB APPLICATION DIAGNOSTIC PARSER (LOG, TXT, JSON, CSV, XML, ZIP)
// ---------------------------------------------------------------------------

export interface WebParseResult {
  summary: WebDiagnosticSummary;
  files: DebuggerUploadedFileMeta[];
  errors: ParsedDiagnosticError[];
  redactedExcerpts: string[];
}

function classifyWebLine(text: string): {
  isError: boolean;
  category: ParsedDiagnosticError['category'];
  severity: Severity;
  exceptionType: string;
} {
  const lower = text.toLowerCase();

  const excMatch = text.match(/\b([A-Z][A-Za-z0-9_]*(?:Error|Exception|Fault))\b/);
  const http5xx = /\b(500|502|503|504|507|508)\b/.test(text) && /(http|status|nginx|gateway|upstream|error|failed|GET|POST|PUT|DELETE)/i.test(text);
  const http4xx = /\b(401|403|404|408|409|422|429)\b/.test(text) && /(http|status|api|error|denied|failed|GET|POST|PUT|DELETE)/i.test(text);

  if (/\b(outofmemory|heap out of memory|javascript heap|allocation failed|oom)\b/i.test(text)) {
    return {
      isError: true,
      category: 'Memory / OOM',
      severity: 'CRITICAL',
      exceptionType: excMatch?.[1] ?? 'OutOfMemoryError',
    };
  }
  if (/(econnrefused|pg::|deadlock|connection pool|too many connections|sqlite|mongodb|redis|prisma|sequelize|sqlstate)/i.test(text)) {
    return {
      isError: true,
      category: 'Database / Storage',
      severity: 'CRITICAL',
      exceptionType: excMatch?.[1] ?? 'DatabaseError',
    };
  }
  if (/(uncaught|typeerror|referenceerror|syntaxerror|chunkloaderror|hydration|cors policy|content security policy|cannot read propert)/i.test(text)) {
    return {
      isError: true,
      category: 'Browser Console / Runtime',
      severity: /(uncaught|chunkloaderror|typeerror|referenceerror)/i.test(text) ? 'HIGH' : 'MEDIUM',
      exceptionType: excMatch?.[1] ?? 'RuntimeConsoleError',
    };
  }
  if (http5xx) {
    const code = text.match(/\b(500|502|503|504|507|508)\b/)?.[1] ?? '500';
    return {
      isError: true,
      category: 'HTTP / Server Error',
      severity: code === '500' || code === '502' || code === '503' ? 'CRITICAL' : 'HIGH',
      exceptionType: `HTTP_${code}`,
    };
  }
  if (/(jwt|token expired|invalid signature|unauthorized|forbidden|csrf|oauth|auth failed)/i.test(text)) {
    return {
      isError: true,
      category: 'Authentication / Permission',
      severity: 'HIGH',
      exceptionType: excMatch?.[1] ?? 'AuthenticationError',
    };
  }
  if (/(etimedout|enotfound|econnreset|tls|ssl|cert_has_expired|socket hang up|network error|failed to fetch)/i.test(text)) {
    return {
      isError: true,
      category: 'Network / Connectivity',
      severity: 'HIGH',
      exceptionType: excMatch?.[1] ?? 'NetworkError',
    };
  }
  if (http4xx) {
    const code = text.match(/\b(401|403|404|408|409|422|429)\b/)?.[1] ?? '400';
    return {
      isError: true,
      category: code === '401' || code === '403' ? 'Authentication / Permission' : 'HTTP / Server Error',
      severity: code === '429' || code === '401' || code === '403' ? 'HIGH' : 'MEDIUM',
      exceptionType: `HTTP_${code}`,
    };
  }
  if (/\b(fatal|critical|panic|emerg|alert)\b/.test(lower)) {
    return {
      isError: true,
      category: 'Application Error',
      severity: 'CRITICAL',
      exceptionType: excMatch?.[1] ?? 'FatalApplicationError',
    };
  }
  if (/\b(error|err|exception|traceback|unhandledpromiserejection|failed)\b/.test(lower)) {
    return {
      isError: true,
      category: 'Application Error',
      severity: excMatch ? 'HIGH' : 'MEDIUM',
      exceptionType: excMatch?.[1] ?? 'ApplicationError',
    };
  }

  return {
    isError: false,
    category: 'Application Error',
    severity: 'INFORMATIONAL',
    exceptionType: 'Info',
  };
}

function parseCsvLines(text: string): Array<Record<string, string>> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const splitRow = (row: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };
  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < Math.min(lines.length, 4000); i++) {
    const cols = splitRow(lines[i]);
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) record[h] = cols[idx] ?? '';
    });
    rows.push(record);
  }
  return rows;
}

export function parseWebDiagnostics(
  uploadedFiles: UploadedDiagnosticFileInput[],
  pastedLogs?: string | null
): WebParseResult {
  const fileMeta: DebuggerUploadedFileMeta[] = [];
  const textSources: Array<{ sourceName: string; format: string; text: string }> = [];

  if (pastedLogs && pastedLogs.trim().length > 0) {
    textSources.push({
      sourceName: 'pasted-logs.log',
      format: 'LOG',
      text: pastedLogs,
    });
    fileMeta.push({
      name: 'pasted-logs.log',
      format: 'LOG',
      sizeBytes: Buffer.byteLength(pastedLogs, 'utf8'),
      status: 'PARSED',
    });
  }

  for (const file of uploadedFiles) {
    const ext = getFileExtension(file.name);
    const rawSize = file.sizeBytes ?? Buffer.byteLength(file.content, file.encoding === 'base64' ? 'base64' : 'utf8');

    if (ext === '.zip') {
      try {
        const buf =
          file.encoding === 'base64'
            ? Buffer.from(file.content, 'base64')
            : Buffer.from(file.content, 'utf8');
        const extracted = extractDiagnosticTextFromZip(buf, 'WEB');
        for (const item of extracted.files) {
          const innerExt = (getFileExtension(item.entryName).replace('.', '') || 'TXT').toUpperCase();
          textSources.push({
            sourceName: `${file.name} -> ${item.entryName}`,
            format: innerExt,
            text: item.text,
          });
        }
        fileMeta.push({
          name: file.name,
          format: 'ZIP',
          sizeBytes: rawSize,
          extractedFilesCount: extracted.files.length,
          status: extracted.files.length > 0 ? 'PARSED' : 'PARTIAL',
          warning: extracted.warnings[0],
        });
      } catch (err) {
        fileMeta.push({
          name: file.name,
          format: 'ZIP',
          sizeBytes: rawSize,
          status: 'SKIPPED',
          warning: err instanceof Error ? err.message : 'Unable to extract ZIP archive.',
        });
      }
    } else {
      const format = (ext.replace('.', '') || 'LOG').toUpperCase();
      const decoded =
        file.encoding === 'base64'
          ? Buffer.from(file.content, 'base64').toString('utf8')
          : file.content;
      textSources.push({ sourceName: file.name, format, text: decoded });
      fileMeta.push({
        name: file.name,
        format,
        sizeBytes: rawSize,
        status: 'PARSED',
      });
    }
  }

  let totalLinesScanned = 0;
  let httpErrorCount = 0;
  let consoleErrorCount = 0;
  let serverExceptionCount = 0;
  let databaseOrNetworkErrorCount = 0;
  let totalRedactions = 0;
  const redactedCategories = new Set<string>();
  const formatsDetected = new Set<string>();
  const errorMap = new Map<string, ParsedDiagnosticError>();
  const redactedExcerpts: string[] = [];

  const bumpCategoryCounters = (cat: ParsedDiagnosticError['category']) => {
    if (cat === 'HTTP / Server Error') httpErrorCount += 1;
    else if (cat === 'Browser Console / Runtime') consoleErrorCount += 1;
    else if (cat === 'Database / Storage' || cat === 'Network / Connectivity') databaseOrNetworkErrorCount += 1;
    else serverExceptionCount += 1;
  };

  for (const src of textSources) {
    formatsDetected.add(src.format);
    const red = redactDiagnosticText(src.text);
    totalRedactions += red.redactionCount;
    for (const c of red.redactedCategories) redactedCategories.add(c);

    const trimmed = red.redactedText.trim();
    const lines = red.redactedText.split(/\r?\n/);
    totalLinesScanned += lines.length;

    // 1. JSON / JSONL structured parsing
    if (src.format === 'JSON' || src.format === 'JSONL' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let jsonHandled = false;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : typeof parsed === 'object' && parsed !== null
            ? Array.isArray((parsed as Record<string, unknown>).logs)
              ? ((parsed as Record<string, unknown>).logs as unknown[])
              : Array.isArray((parsed as Record<string, unknown>).errors)
                ? ((parsed as Record<string, unknown>).errors as unknown[])
                : [parsed]
            : [];
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const level = String(obj.level ?? obj.severity ?? '').toUpperCase();
          const msg = String(obj.message ?? obj.error ?? obj.msg ?? obj.detail ?? '').trim();
          const stack = obj.stack || obj.stackTrace ? String(obj.stack ?? obj.stackTrace) : null;
          const status = obj.status ?? obj.statusCode ?? obj.httpStatus;
          const combined = `${level} ${status ? `HTTP ${status}` : ''} ${msg} ${stack ?? ''}`.trim();
          const cls = classifyWebLine(combined);
          if (cls.isError || level === 'ERROR' || level === 'FATAL' || level === 'CRITICAL') {
            bumpCategoryCounters(cls.category);
            if (redactedExcerpts.length < 10) redactedExcerpts.push(combined.slice(0, 700));
            pushOrDedupeError(errorMap, {
              id: makeErrorId(`${src.sourceName}:JSON:${cls.exceptionType}:${msg}`),
              title: `${cls.exceptionType}: ${(msg || combined).slice(0, 90)}`,
              category: cls.category,
              severity: level === 'CRITICAL' || level === 'FATAL' ? 'CRITICAL' : cls.severity,
              exceptionType: cls.exceptionType,
              message: (msg || combined).slice(0, 400),
              stackTrace: stack ? stack.slice(0, 3000) : null,
              processName: obj.service ? String(obj.service) : null,
              packageName: null,
              pid: null,
              timestamp: obj.timestamp ? String(obj.timestamp) : null,
              sourceFile: src.sourceName,
              lineNumber: null,
              occurrences: 1,
            });
          }
        }
        jsonHandled = true;
      } catch {
        // Not single JSON document — try line-by-line JSONL below
      }
      if (jsonHandled) continue;
    }

    // 2. CSV structured parsing
    if (src.format === 'CSV') {
      const rows = parseCsvLines(red.redactedText);
      if (rows.length > 0) {
        rows.forEach((row, idx) => {
          const combined = Object.values(row).join(' ');
          const cls = classifyWebLine(combined);
          const lvl = (row.level ?? row.severity ?? '').toUpperCase();
          if (cls.isError || lvl === 'ERROR' || lvl === 'CRITICAL' || lvl === 'FATAL') {
            bumpCategoryCounters(cls.category);
            const msg = row.message || row.error || combined;
            if (redactedExcerpts.length < 10) redactedExcerpts.push(msg.slice(0, 600));
            pushOrDedupeError(errorMap, {
              id: makeErrorId(`${src.sourceName}:CSV:${cls.exceptionType}:${msg}`),
              title: `${cls.exceptionType}: ${msg.slice(0, 90)}`,
              category: cls.category,
              severity: lvl === 'CRITICAL' || lvl === 'FATAL' ? 'CRITICAL' : cls.severity,
              exceptionType: cls.exceptionType,
              message: msg.slice(0, 400),
              stackTrace: row.stack || row.stacktrace || null,
              processName: row.service || row.component || null,
              packageName: null,
              pid: null,
              timestamp: row.timestamp || row.time || null,
              sourceFile: src.sourceName,
              lineNumber: idx + 2,
              occurrences: 1,
            });
          }
        });
        continue;
      }
    }

    // 3. XML diagnostic parsing
    if (src.format === 'XML' || trimmed.startsWith('<?xml') || /^<(error|errors|logs|log|exception|testcase)/i.test(trimmed)) {
      const xmlBlocks = red.redactedText.match(/<(?:error|exception|failure|record|entry)[^>]*>[\s\S]*?<\/(?:error|exception|failure|record|entry)>/gi) ?? [];
      if (xmlBlocks.length > 0) {
        for (const block of xmlBlocks) {
          const msgMatch = block.match(/<(?:message|detail|description)[^>]*>([\s\S]*?)<\/(?:message|detail|description)>/i);
          const typeMatch = block.match(/type=["']([^"']+)["']/i) || block.match(/<(?:type|exception)[^>]*>([^<]+)<\/(?:type|exception)>/i);
          const stackMatch = block.match(/<(?:stack|stacktrace|trace)[^>]*>([\s\S]*?)<\/(?:stack|stacktrace|trace)>/i);
          const msg = (msgMatch?.[1] ?? block.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
          const cls = classifyWebLine(`${typeMatch?.[1] ?? ''} ${msg}`);
          bumpCategoryCounters(cls.category);
          if (redactedExcerpts.length < 10) redactedExcerpts.push(msg.slice(0, 700));
          pushOrDedupeError(errorMap, {
            id: makeErrorId(`${src.sourceName}:XML:${typeMatch?.[1] ?? cls.exceptionType}:${msg}`),
            title: `${typeMatch?.[1] ?? cls.exceptionType}: ${msg.slice(0, 90)}`,
            category: cls.category,
            severity: cls.severity === 'INFORMATIONAL' ? 'HIGH' : cls.severity,
            exceptionType: typeMatch?.[1] ?? cls.exceptionType,
            message: msg.slice(0, 400),
            stackTrace: stackMatch?.[1]?.trim().slice(0, 3000) ?? null,
            processName: null,
            packageName: null,
            pid: null,
            timestamp: null,
            sourceFile: src.sourceName,
            lineNumber: null,
            occurrences: 1,
          });
        }
        continue;
      }
    }

    // 4. Plain-text / Server Log / Browser Console / Stack Trace line-by-line parser
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;

      // Support JSONL line
      if (line.trim().startsWith('{') && line.trim().endsWith('}')) {
        try {
          const obj = JSON.parse(line.trim()) as Record<string, unknown>;
          const combined = `${obj.level ?? ''} ${obj.status ?? ''} ${obj.message ?? obj.error ?? ''}`;
          const cls = classifyWebLine(combined);
          if (cls.isError) {
            bumpCategoryCounters(cls.category);
            pushOrDedupeError(errorMap, {
              id: makeErrorId(`${src.sourceName}:JSONL:${cls.exceptionType}:${combined}`),
              title: `${cls.exceptionType}: ${String(obj.message ?? obj.error ?? combined).slice(0, 90)}`,
              category: cls.category,
              severity: cls.severity,
              exceptionType: cls.exceptionType,
              message: String(obj.message ?? obj.error ?? combined).slice(0, 400),
              stackTrace: obj.stack ? String(obj.stack).slice(0, 3000) : null,
              processName: obj.service ? String(obj.service) : null,
              packageName: null,
              pid: null,
              timestamp: obj.timestamp ? String(obj.timestamp) : null,
              sourceFile: src.sourceName,
              lineNumber: i + 1,
              occurrences: 1,
            });
          }
          continue;
        } catch {
          // Fall through to text classifier
        }
      }

      const cls = classifyWebLine(line);
      if (!cls.isError) continue;

      const tsMatch = line.match(/(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)/);
      const stackLines = [line];
      let j = i + 1;
      while (j < lines.length && j < i + 30) {
        const next = lines[j];
        if (
          /^\s+at\s+/.test(next) ||
          /^\s+File\s+"/.test(next) ||
          /^\s*Caused by:/i.test(next) ||
          /^\s*\.\.\.\s+\d+\s+more/.test(next) ||
          /^\s+\^+\s*$/.test(next)
        ) {
          stackLines.push(next);
          j += 1;
        } else {
          break;
        }
      }

      const hasStack = stackLines.length > 1;
      const stackTrace = hasStack ? stackLines.join('\n').slice(0, 3500) : null;
      bumpCategoryCounters(cls.category);
      if (redactedExcerpts.length < 10) {
        redactedExcerpts.push((stackTrace ?? line).slice(0, 800));
      }

      pushOrDedupeError(errorMap, {
        id: makeErrorId(`${src.sourceName}:${cls.exceptionType}:${line.slice(0, 80)}`),
        title: `${cls.exceptionType}: ${line.trim().slice(0, 90)}`,
        category: cls.category,
        severity: cls.severity,
        exceptionType: cls.exceptionType,
        message: line.trim().slice(0, 400),
        stackTrace,
        processName: null,
        packageName: null,
        pid: null,
        timestamp: tsMatch?.[1] ?? null,
        sourceFile: src.sourceName,
        lineNumber: i + 1,
        occurrences: 1,
      });

      if (hasStack) {
        i = j - 1;
      }
    }
  }

  const errors = Array.from(errorMap.values()).sort((a, b) => {
    const sevDiff = severityRank(b.severity) - severityRank(a.severity);
    if (sevDiff !== 0) return sevDiff;
    return b.occurrences - a.occurrences;
  });

  return {
    summary: {
      extractedFiles: textSources.map((s) => s.sourceName).slice(0, 20),
      formatsDetected: Array.from(formatsDetected),
      totalLinesScanned,
      httpErrorCount,
      consoleErrorCount,
      serverExceptionCount,
      databaseOrNetworkErrorCount,
      redactionCount: totalRedactions,
      redactedCategories: Array.from(redactedCategories),
    },
    files: fileMeta,
    errors: errors.slice(0, 40),
    redactedExcerpts,
  };
}
