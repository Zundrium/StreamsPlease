import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import type {
  BackendArgsTuple,
  BackendCall,
  BackendCommand,
  BackendResult
} from '$lib/backend/command-contract';

export type { BackendCall, BackendCommand } from '$lib/backend/command-contract';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isAndroid(): boolean {
  return isTauri() && /Android/i.test(navigator.userAgent);
}

export function isDesktop(): boolean {
  return isTauri() && !isAndroid();
}

export function isWindows(): boolean {
  return isDesktop() && /Windows/i.test(navigator.userAgent);
}

export async function openDisplaySettings() {
  if (isWindows()) await openUrl('ms-settings:display');
}

let television = false;

export function isTelevision(): boolean {
  return television;
}

export async function detectTelevision(): Promise<void> {
  television = !isDesktop() && await callBackend('is_television').catch(() => false);
  document.documentElement.toggleAttribute('data-television', television);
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

export const PROVIDER_CONFIG_CHANGED = 'provider-config-changed';

export async function onProviderConfigChanged(receive: () => void): Promise<() => void> {
  if (isTauri()) return listen(PROVIDER_CONFIG_CHANGED, receive);
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(PROVIDER_CONFIG_CHANGED, receive);
  return () => window.removeEventListener(PROVIDER_CONFIG_CHANGED, receive);
}

export function callBackend<K extends BackendCommand>(
  name: K,
  ...args: BackendArgsTuple<K>
): Promise<BackendResult<K>> {
  if (isTauri()) return invoke<BackendResult<K>>(name, args[0]);
  return import('$lib/backend/preview/handlers').then(({ callPreviewBackend }) => callPreviewBackend(name, ...args));
}

callBackend satisfies BackendCall;
