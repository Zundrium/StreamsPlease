import { callBackend, isTauri } from '$lib/backend/invoke';
import { MAX_LIBRARY_FILE_BYTES } from '$lib/library/limits';

function backupFileName(): string {
  return `streamsplease-library-${new Date().toISOString().slice(0, 10)}.json`;
}

function sourceSize(contents: string): number {
  return new TextEncoder().encode(contents).byteLength;
}

function ensureFileSize(size: number): void {
  if (size > MAX_LIBRARY_FILE_BYTES) {
    throw new Error('The selected library file is too large.');
  }
}

async function readFile(file: File | undefined): Promise<string | null> {
  if (!file) return null;
  ensureFileSize(file.size);
  return file.text();
}

function pickBrowserFile(): Promise<string | null> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.hidden = true;
  return new Promise<string | null>((resolve, reject) => {
    input.addEventListener('change', () => {
      void readFile(input.files?.[0]).then(resolve, reject);
    }, { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    document.body.append(input);
    input.click();
  }).finally(() => input.remove());
}

function downloadBrowserFile(contents: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = backupFileName();
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function readLibraryFile(): Promise<string | null> {
  if (isTauri()) return callBackend('import_library_file');
  return pickBrowserFile();
}

export async function writeLibraryFile(contents: string): Promise<boolean> {
  ensureFileSize(sourceSize(contents));
  if (isTauri()) {
    return callBackend('export_library_file', { contents });
  }
  downloadBrowserFile(contents);
  return true;
}
