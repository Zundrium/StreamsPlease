import { PROVIDER_CONFIG_CHANGED } from '$lib/backend/invoke';
import type { PreviewHandlers } from '$lib/backend/preview/types';
import type { ConfiguredProvider, ProviderConfig, ProviderOffer } from '$lib/torrent/types';

export const PREVIEW_ARCHIVE: ConfiguredProvider = {
  id: 'example-archive', label: 'Example Archive', description: 'Fictional series archive with a weekly schedule', category: 'anime',
  enabled: true, capabilities: ['archive', 'schedule'], pagePrefix: ''
};
export const PREVIEW_INDEX: ConfiguredProvider = {
  id: 'example-index', label: 'Example Index', description: 'Fictional release index with season packs', category: 'anime',
  enabled: true, capabilities: ['search', 'torrentFile', 'releasePage']
};
export const PREVIEW_FILMS: ConfiguredProvider = {
  id: 'example-films', label: 'Example Films', description: 'Fictional HDR and standard releases', category: 'general',
  enabled: true, capabilities: ['search']
};

const UNREACHABLE = 'The provider configuration could not be reached.';

function scenario(name = 'providers'): string | null {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(name);
}

type Origin = Pick<ProviderConfig, 'url' | 'file'>;

function previewConfig(origin: Origin = { url: 'https://example.com/providers.json' }): ProviderConfig {
  const providers = [PREVIEW_ARCHIVE, PREVIEW_INDEX];
  if (scenario('hdr') === '1') providers.push(PREVIEW_FILMS);
  return { name: 'Example sources', ...origin, updatedAt: Date.now(), providers };
}

function initialConfig(): ProviderConfig | null {
  const mode = scenario();
  if (mode === 'none') return null;
  if (mode === 'file') return previewConfig({ file: 'my-sources.json' });
  return mode === 'error' ? { ...previewConfig(), error: UNREACHABLE } : previewConfig();
}

let config = initialConfig();

function announce<T extends ProviderConfig | null>(next: T): T {
  config = next;
  if (typeof window !== 'undefined') window.dispatchEvent?.(new Event(PROVIDER_CONFIG_CHANGED));
  return next;
}

function requireConfig(): ProviderConfig {
  if (!config) throw new Error('Add a source configuration first.');
  return config;
}

export function requireProvider(id: string, capability: ConfiguredProvider['capabilities'][number]): void {
  const provider = requireConfig().providers.find((item) => item.id === id);
  if (!provider?.capabilities.includes(capability)) throw new Error('This preview source does not support the request.');
}

export function requireArchive(): void {
  requireProvider(PREVIEW_ARCHIVE.id, 'archive');
}

function chooseFile(): ProviderConfig | null {
  const mode = scenario('file');
  if (mode === 'cancel') return null;
  if (mode === 'invalid') throw new Error('The provider configuration is not valid JSON.');
  return announce(previewConfig({ file: 'my-sources.json' }));
}

let copyFails = scenario('copy') === 'fail';

function deviceOffer(device: string): ProviderOffer | null {
  if (device === 'preview-offline') {
    throw new Error('Not reachable. Open StreamsPlease on that device, or remove it here if you unlinked it there.');
  }
  const { name, providers } = previewConfig();
  return device === 'preview-idle' ? null : { name, providers: providers.length };
}

function copyFrom(device: string): ProviderConfig {
  if (!deviceOffer(device)) throw new Error('Kitchen tablet has no provider configuration.');
  if (copyFails) {
    copyFails = false;
    throw new Error(UNREACHABLE);
  }
  return announce(previewConfig(scenario('copy') === 'file' ? { file: 'my-sources.json' } : undefined));
}

function refreshed(): ProviderConfig {
  const current = requireConfig();
  if (current.file) return current;
  return scenario() === 'error' ? { ...current, error: UNREACHABLE } : previewConfig({ url: current.url });
}

export const providerHandlers = {
  provider_config: () => structuredClone(config),
  provider_config_set: ({ url }) => {
    if (!URL.canParse(url) || !url.startsWith('https://')) throw new Error('Enter an https link to a provider configuration.');
    if (new URL(url).host === 'offline.example.com') throw new Error(UNREACHABLE);
    return announce(previewConfig({ url }));
  },
  provider_config_choose: chooseFile,
  provider_config_can_choose: () => scenario('file') !== 'unavailable',
  provider_config_refresh: () => announce(refreshed()),
  provider_config_remove: () => announce(null),
  device_provider_offer: ({ device }) => deviceOffer(device),
  device_provider_copy: ({ device }) => copyFrom(device)
} satisfies Partial<PreviewHandlers>;
