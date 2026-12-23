import { Channel, invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { callPreviewBackend, SINTEL_MAGNET } from '$lib/backend/preview';
import type {
  BackendArgsTuple,
  BackendCall,
  BackendCommand,
  BackendResult
} from '$lib/backend/commands';

export { SINTEL_MAGNET };
export type { BackendCall, BackendCommand } from '$lib/backend/commands';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isAndroid(): boolean {
  return isTauri() && /Android/i.test(navigator.userAgent);
}

export function isDesktop(): boolean {
  return isTauri() && !isAndroid();
}

export async function openTrailerPage(url: string): Promise<void> {
  if (isAndroid()) return openUrl(url);
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function connectMobileEvents(receive: (value: unknown) => void): Promise<void> {
  const onEvent = new Channel<unknown>();
  onEvent.onmessage = receive;
  return callBackend('mobile_events', { onEvent });
}

export function callBackend<K extends BackendCommand>(
  name: K,
  ...args: BackendArgsTuple<K>
): Promise<BackendResult<K>> {
  if (isTauri()) return invoke<BackendResult<K>>(name, args[0]);
  return callPreviewBackend(name, ...args);
}

callBackend satisfies BackendCall;
