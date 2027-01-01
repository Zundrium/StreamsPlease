import { validSearchQuery } from '$lib/catalog/providers';
import type { EpisodeRelease, ReleaseDownload } from '$lib/catalog/types';
import { hdrFormat, titleWithoutHdrLabels, type HdrFormat } from '$lib/player/hdr';
import { releaseName } from '$lib/torrent/media';
import type { SearchRelease } from '$lib/torrent/types';

type Loader = (query: string) => Promise<SearchRelease[]>;
type Variants = { hdr: SearchRelease[]; standard: SearchRelease[] };

function archiveDownloads(downloads: ReleaseDownload[], formats: readonly HdrFormat[]) {
  const preferred: ReleaseDownload[] = [];
  const ordinary: ReleaseDownload[] = [];
  for (const download of downloads) {
    const format = hdrFormat(releaseName(download));
    if (!format) ordinary.push(download);
    else if (formats.includes(format) && download.seeders !== 0) preferred.push(download);
  }
  return { preferred, ordinary };
}

export function generalArchive(releases: EpisodeRelease[], formats: readonly HdrFormat[]) {
  const hdr: EpisodeRelease[] = [];
  const standard: EpisodeRelease[] = [];
  for (const episode of releases) {
    const { preferred, ordinary } = archiveDownloads(episode.downloads, formats);
    if (preferred.length) hdr.push({ ...episode, downloads: preferred });
    if (ordinary.length) standard.push({ ...episode, downloads: ordinary });
  }
  return { hdr, standard };
}

function hdrQuery(term: string, formats: readonly HdrFormat[]) {
  if (!formats.length || hdrFormat(term)) return;
  const suffix = formats.includes('hdr10') ? 'HDR' : formats.includes('hlg') ? 'HLG' : 'Dolby Vision';
  const query = term + ' ' + suffix;
  if (validSearchQuery(query)) return query;
}

function matchingRelease(release: SearchRelease) {
  const title = release.title.replace(/\b4k\b/i, '2160p');
  const quality = title.search(/\b(?:480|540|576|720|1080|1440|2160)p\b/i);
  const prefix = title.slice(0, quality);
  if (quality < 0 || !hdrFormat(prefix)) return title === release.title ? release : { ...release, matchTitle: title };
  return { ...release, matchTitle: titleWithoutHdrLabels(prefix) + ' ' + title.slice(quality) };
}

function split(releases: SearchRelease[], formats: readonly HdrFormat[]): Variants {
  const hdr: SearchRelease[] = [];
  const standard: SearchRelease[] = [];
  const seen = new Set<string>();
  const tagged = new Set(releases.filter(item => hdrFormat(item.title)).map(item => item.infoHash));
  for (const release of releases) {
    const format = hdrFormat(release.title);
    if (format ? !formats.includes(format) || !release.seeders : tagged.has(release.infoHash)) continue;
    const key = release.infoHash + release.title;
    if (seen.has(key)) continue;
    seen.add(key);
    (format ? hdr : standard).push(matchingRelease(release));
  }
  return { hdr, standard };
}

export function generalSearch(load: Loader, formats: readonly HdrFormat[], warn: (reason: unknown) => void) {
  const requests = new Map<string, Promise<Variants>>();
  function variants(term: string) {
    const key = term.trim().toLowerCase();
    const pending = requests.get(key) ?? search(term, load, formats, warn);
    requests.set(key, pending);
    return pending;
  }
  return {
    hdr: async (term: string) => (await variants(term)).hdr,
    standard: async (term: string) => (await variants(term)).standard,
    all: (term: string) => variants(term).then(({ hdr, standard }) => [...hdr, ...standard])
  };
}

async function search(term: string, load: Loader, formats: readonly HdrFormat[], warn: (reason: unknown) => void) {
  const query = hdrQuery(term, formats);
  const targeted = query ? await load(query).catch(reason => {
    warn(reason);
    return [];
  }) : [];
  const ordinary = await load(term).catch(reason => {
    if (!targeted.length) throw reason;
    warn(reason);
    return [];
  });
  return split([...targeted, ...ordinary], formats);
}
