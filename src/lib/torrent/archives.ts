import { DAY_ORDER, type ArchiveIndex, type ScheduleResponse } from '$lib/catalog/types';
import { errorMessage } from '$lib/shared/errors';
import type { ConfiguredProvider, TorrentProviderId } from '$lib/torrent/types';

type Loaded<T> = { provider: ConfiguredProvider; value: T };

async function loadAll<T>(
  providers: readonly ConfiguredProvider[], load: (provider: TorrentProviderId) => Promise<T>
) {
  const settled = await Promise.allSettled(providers.map(({ id }) => load(id)));
  const loaded: Loaded<T>[] = [];
  const warnings: string[] = [];
  settled.forEach((result, position) => {
    const provider = providers[position];
    if (result.status === 'fulfilled') loaded.push({ provider, value: result.value });
    else warnings.push(`${provider.label}: ${errorMessage(result.reason)}`);
  });
  const [first] = settled;
  if (!loaded.length && first?.status === 'rejected') throw first.reason;
  return { loaded, warnings };
}

export async function loadArchiveIndex(
  providers: readonly ConfiguredProvider[], load: (provider: TorrentProviderId) => Promise<ArchiveIndex>
): Promise<ArchiveIndex> {
  const { loaded, warnings } = await loadAll(providers, load);
  const shows = loaded.flatMap(({ provider, value }) => value.shows.map((show) => ({ ...show, provider: provider.id })));
  const cacheWarning = [...loaded.flatMap(({ value }) => value.cacheWarning ?? []), ...warnings].join(' ');
  return cacheWarning ? { shows, cacheWarning } : { shows };
}

export async function loadArchiveSchedule(
  providers: readonly ConfiguredProvider[],
  timezone: string,
  load: (provider: TorrentProviderId, timezone: string) => Promise<ScheduleResponse>
): Promise<ScheduleResponse> {
  const { loaded } = await loadAll(providers, (id) => load(id, timezone));
  const schedule: ScheduleResponse['schedule'] = {};
  for (const day of loaded.length ? DAY_ORDER : []) {
    schedule[day] = loaded.flatMap(({ provider, value }) =>
      (value.schedule[day] ?? []).map((show) => ({ ...show, provider: provider.id })));
  }
  return { tz: loaded[0]?.value.tz ?? timezone, schedule };
}
