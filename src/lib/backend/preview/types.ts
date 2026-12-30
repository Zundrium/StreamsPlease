import type { BackendArgs, BackendCommand, BackendResult } from '$lib/backend/command-contract';

export type PreviewHandlers = {
  [K in BackendCommand]: (args: BackendArgs<K>) => BackendResult<K> | Promise<BackendResult<K>>;
};
