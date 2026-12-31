import type { ConfiguredProvider, ProviderConfig } from '$lib/torrent/types';

export function provider(id: string, fields: Partial<ConfiguredProvider> = {}): ConfiguredProvider {
  return { id, label: `Example ${id}`, description: '', category: 'anime', enabled: true, capabilities: ['search', 'torrentFile'], ...fields };
}

export const archiveProvider = provider('archive', { capabilities: ['archive', 'schedule'], pagePrefix: '' });
export const indexProvider = provider('index');

export function providerConfig(providers: ConfiguredProvider[], fields: Partial<ProviderConfig> = {}): ProviderConfig {
  return { name: 'Example', url: 'https://example.com/providers.json', updatedAt: 1, providers, ...fields };
}
