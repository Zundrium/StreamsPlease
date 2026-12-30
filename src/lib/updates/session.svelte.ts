import { isAndroid, isTauri } from '$lib/backend/invoke';
import { checkForUpdate, createUpdateController, installPendingUpdate } from '$lib/updates/controller';
import type { AppUpdateStatus } from '$lib/updates/types';

export class UpdateSession {
  status = $state<AppUpdateStatus | null>(null);
  private readonly controller = createUpdateController({
    checkForUpdate, installPendingUpdate,
    onStatusChange: status => (this.status = status)
  });

  start = () => {
    if (isTauri()) void this.controller.check();
  };

  check = async () => {
    if (this.status?.phase !== 'downloading') await this.controller.check();
    return this.status !== null;
  };

  accept = async () => {
    if (!isTauri()) return;
    await this.controller.accept();
    if (isAndroid() && this.status?.phase === 'downloading') this.status = null;
  };
}
