import { errorMessage } from '$lib/shared/errors';

export type TransferAction = 'import' | 'export';
type TransferResult = {
  action: TransferAction;
  kind: 'success' | 'error';
  description: string;
};

export class SettingsTransfer {
  busy = $state<TransferAction | null>(null);
  result = $state.raw<TransferResult | null>(null);

  async run(action: TransferAction, task: () => Promise<string | undefined>): Promise<void> {
    if (this.busy) return;
    this.busy = action;
    this.result = null;
    try {
      const description = await task();
      if (description) this.result = { action, kind: 'success', description };
    } catch (reason) {
      this.result = { action, kind: 'error', description: errorMessage(reason) };
    } finally {
      this.busy = null;
    }
  }
}

export function libraryTransferTitle({ kind, action }: TransferResult): string {
  if (kind === 'error') return `Could not ${action} library`;
  return action === 'import' ? 'Library imported' : 'Library exported';
}
