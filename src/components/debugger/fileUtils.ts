export interface QueuedDiagnosticFile {
  id: string;
  file: File;
  name: string;
  format: string;
  sizeBytes: number;
  status: 'READY' | 'READING' | 'ANALYZED' | 'ERROR';
  errorMessage?: string;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function inferFormatFromFileName(name: string): string {
  const lower = name.trim().toLowerCase();
  const idx = lower.lastIndexOf('.');
  if (idx >= 0) {
    return lower.slice(idx + 1).toUpperCase();
  }
  if (lower.includes('anr')) return 'ANR';
  if (lower.includes('logcat')) return 'LOG';
  return 'TXT';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function readDiagnosticFilesForUpload(
  items: QueuedDiagnosticFile[],
  maxBytesPerFile = 14 * 1024 * 1024
): Promise<
  Array<{
    name: string;
    content: string;
    encoding: 'utf8' | 'base64';
    sizeBytes: number;
  }>
> {
  const payload: Array<{
    name: string;
    content: string;
    encoding: 'utf8' | 'base64';
    sizeBytes: number;
  }> = [];

  for (const item of items) {
    if (item.sizeBytes > maxBytesPerFile) {
      throw new Error(
        `"${item.name}" exceeds the ${Math.round(maxBytesPerFile / (1024 * 1024))} MB upload limit.`
      );
    }
    const isZip = item.name.toLowerCase().endsWith('.zip');
    if (isZip) {
      const buf = await item.file.arrayBuffer();
      payload.push({
        name: item.name,
        content: arrayBufferToBase64(buf),
        encoding: 'base64',
        sizeBytes: item.sizeBytes,
      });
    } else {
      const text = await item.file.text();
      payload.push({
        name: item.name,
        content: text,
        encoding: 'utf8',
        sizeBytes: item.sizeBytes,
      });
    }
  }

  return payload;
}
