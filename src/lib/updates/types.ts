export type UpdateCheckResult =
  | { status: 'notConfigured' }
  | { status: 'upToDate' }
  | {
      status: 'available';
      version: string;
      currentVersion: string;
      notes?: string | null;
    };

export type UpdateDownloadEvent =
  | { event: 'started'; data: { contentLength: number | null } }
  | { event: 'progress'; data: { chunkLength: number } }
  | { event: 'finished' };

export type AppUpdateStatus =
  | {
      phase: 'available';
      version: string;
      currentVersion: string;
      notes?: string | null;
    }
  | {
      phase: 'downloading';
      version: string;
      downloadedBytes: number;
      totalBytes?: number;
    }
  | { phase: 'error'; message: string };
