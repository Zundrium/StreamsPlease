import { Channel } from '@tauri-apps/api/core';
import { callBackend } from '$lib/backend/invoke';
import type { AppUpdateStatus, UpdateCheckResult, UpdateDownloadEvent } from '$lib/updates/types';
import { errorMessage } from '$lib/shared/errors';

export function checkForUpdate(): Promise<UpdateCheckResult> {
  return callBackend('check_for_update');
}

export async function installPendingUpdate(
  onEvent: (event: UpdateDownloadEvent) => void
): Promise<void> {
  const channel = new Channel<UpdateDownloadEvent>();
  channel.onmessage = onEvent;
  await callBackend('install_update', { onEvent: channel });
}

type AvailableUpdate = Extract<UpdateCheckResult, { status: 'available' }>;

type UpdateControllerOptions = {
  checkForUpdate: () => Promise<UpdateCheckResult>;
  installPendingUpdate: (onEvent: (event: UpdateDownloadEvent) => void) => Promise<void>;
  onStatusChange: (status: AppUpdateStatus | null) => void;
};

class UpdateController {
  private readonly options: UpdateControllerOptions;
  private availableUpdate: AvailableUpdate | null = null;
  private operation: Promise<void> | null = null;
  private status: AppUpdateStatus | null = null;

  constructor(options: UpdateControllerOptions) {
    this.options = options;
  }

  private setStatus(nextStatus: AppUpdateStatus | null): void {
    this.status = nextStatus;
    this.options.onStatusChange(nextStatus);
  }

  private reportFailure(reason: unknown): void {
    this.setStatus({ phase: 'error', message: errorMessage(reason) });
  }

  private async performCheck(): Promise<void> {
    this.availableUpdate = null;
    this.setStatus(null);
    try {
      const result = await this.options.checkForUpdate();
      if (result.status !== 'available') return;
      this.availableUpdate = result;
      const { version, currentVersion, notes } = result;
      this.setStatus({ phase: 'available', version, currentVersion, notes });
    } catch (reason) {
      this.reportFailure(reason);
    }
  }

  private readonly progress = (event: UpdateDownloadEvent): void => {
    const { status } = this;
    if (status?.phase !== 'downloading') return;
    if (event.event === 'started') {
      this.setStatus({ ...status, totalBytes: event.data.contentLength ?? undefined });
    } else if (event.event === 'progress') {
      this.setStatus({ ...status, downloadedBytes: status.downloadedBytes + event.data.chunkLength });
    } else if (status.totalBytes) {
      this.setStatus({ ...status, downloadedBytes: status.totalBytes });
    }
  };

  private async performInstall(update: AvailableUpdate): Promise<void> {
    this.setStatus({ phase: 'downloading', version: update.version, downloadedBytes: 0 });
    try {
      await this.options.installPendingUpdate(this.progress);
    } catch (reason) {
      this.reportFailure(reason);
    }
  }

  private begin(action: () => Promise<void>): Promise<void> {
    if (this.operation) return this.operation;
    this.operation = action().finally(() => { this.operation = null; });
    return this.operation;
  }

  readonly check = () => this.begin(() => this.performCheck());

  readonly accept = () => {
    const update = this.availableUpdate;
    return update ? this.begin(() => this.performInstall(update)) : Promise.resolve();
  };
}

export function createUpdateController(options: UpdateControllerOptions) {
  const { check, accept } = new UpdateController(options);
  return { check, accept };
}
