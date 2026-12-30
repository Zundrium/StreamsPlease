import type { BackendArgsTuple, BackendCall, BackendCommand, BackendResult } from '$lib/backend/command-contract';

type Commands = {
  [K in BackendCommand]?: (...args: BackendArgsTuple<K>) => BackendResult<K> | Promise<BackendResult<K>>;
};

export function fakeBackend(commands: Commands): BackendCall {
  return async function invoke<K extends BackendCommand>(
    command: K, ...args: BackendArgsTuple<K>
  ): Promise<BackendResult<K>> {
    const handler = commands[command];
    if (!handler) throw new Error('Unexpected ' + command);
    return handler(...args);
  };
}
