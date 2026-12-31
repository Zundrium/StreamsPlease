import type { ConfiguredProvider, ProviderCapability } from '$lib/torrent/types';

export function supports(provider: ConfiguredProvider, capability: ProviderCapability): boolean {
  return provider.capabilities.includes(capability);
}

function prefix({ id, pagePrefix }: ConfiguredProvider): string {
  return pagePrefix ?? `${id}--`;
}

export function pageOwner(page: string, providers: readonly ConfiguredProvider[]): ConfiguredProvider | undefined {
  if (!page || /^(?:anilist|imdb|torrent)-/.test(page)) return;
  return providers
    .filter((provider) => supports(provider, 'archive') && page.startsWith(prefix(provider)))
    .sort((left, right) => prefix(right).length - prefix(left).length)[0];
}
