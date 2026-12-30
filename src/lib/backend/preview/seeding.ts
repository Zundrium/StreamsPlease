import type { SeedingEpisode, SeedingOverview } from '$lib/torrent/types';
import type { PreviewHandlers } from '$lib/backend/preview/types';

const GIB = 1024 ** 3;
const previewSeedingStartedAt = Date.now();
let previewTargetRatio = 1.5;
let previewUploadLimitBps: number | null = null;
const previewSeedingEpisodes: SeedingEpisode[] = [
  {
    infoHash: '08ada5a7a6183aae1e09d831df6748d566095a10',
    name: 'Sintel.2010.1080p.mkv',
    status: 'seeding',
    sizeBytes: 1_294_727_168,
    downloadedBytes: 1_294_727_168,
    uploadedBytes: 1_120_000_000,
    ratio: 0,
    uploadSpeedMbps: 0.42,
    peers: 6,
    addedAt: previewSeedingStartedAt - 26 * 60_000,
    lastActiveAt: previewSeedingStartedAt - 4 * 60_000
  },
  {
    infoHash: '1f3c5a7b9d0e2f4a6c8e0b1d3f5a7c9e1b3d5f70',
    name: '[Example] Grand Blue S3 - 03 (1080p).mkv',
    status: 'seeding',
    sizeBytes: 1_446_000_000,
    downloadedBytes: 1_446_000_000,
    uploadedBytes: 402_000_000,
    ratio: 0,
    uploadSpeedMbps: 0.18,
    peers: 3,
    addedAt: previewSeedingStartedAt - 3 * 3_600_000,
    lastActiveAt: previewSeedingStartedAt - 2 * 3_600_000
  },
  {
    infoHash: '2a4c6e8f0b1d3f5a7c9e1b3d5f7092b4d6f8a0c2',
    name: '[Example] Black Torch - 02 (720p).mkv',
    status: 'partial',
    sizeBytes: 731_000_000,
    downloadedBytes: 214_000_000,
    uploadedBytes: 18_400_000,
    ratio: 0,
    uploadSpeedMbps: 0,
    peers: 0,
    addedAt: previewSeedingStartedAt - 26 * 3_600_000,
    lastActiveAt: previewSeedingStartedAt - 25 * 3_600_000
  }
];

function currentEpisodes(): SeedingEpisode[] {
  const elapsed = (Date.now() - previewSeedingStartedAt) / 1000;
  return previewSeedingEpisodes.map((episode) => {
    const uploadedBytes = episode.uploadedBytes + elapsed * episode.uploadSpeedMbps * 1024 ** 2;
    return { ...episode, uploadedBytes, ratio: uploadedBytes / episode.sizeBytes };
  });
}

function previewSeedingOverview(): SeedingOverview {
  const episodes = currentEpisodes();
  return {
    targetRatio: previewTargetRatio,
    defaultTargetRatio: 1.5,
    cacheLimitBytes: 10 * GIB,
    cacheUsedBytes: episodes.reduce((total, episode) => total + episode.sizeBytes, 0),
    totalUploadedBytes: episodes.reduce((total, episode) => total + episode.uploadedBytes, 0),
    uploadSpeedMbps: episodes.reduce((total, episode) => total + episode.uploadSpeedMbps, 0),
    uploadLimitBps: previewUploadLimitBps,
    episodes
  };
}

export const seedingHandlers = {
  transfer_speeds: () => {
    const wobble = (Math.sin(Date.now() / 2_400) + 1) / 2;
    const uploadMbps = previewSeedingEpisodes.reduce((total, episode) => total + episode.uploadSpeedMbps, 0);
    const uploadLimitMbps = previewUploadLimitBps === null ? Infinity : previewUploadLimitBps / 1024 ** 2;
    return {
      downloadMbps: 2.6 + wobble * 2.4,
      uploadMbps: Math.min(uploadLimitMbps, uploadMbps * (0.8 + wobble * 0.4))
    };
  },
  remove_torrent: ({ infoHash }) => {
    const index = previewSeedingEpisodes.findIndex((episode) => episode.infoHash === infoHash);
    if (index < 0) throw new Error('This episode is no longer cached.');
    previewSeedingEpisodes.splice(index, 1);
  },
  seeding_overview: () => previewSeedingOverview(),
  set_seeding_target_ratio: ({ ratio }) => {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0.5 || ratio > 10) {
      throw new Error('Choose a seeding ratio between 0.5 and 10.');
    }
    previewTargetRatio = Math.round(ratio * 100) / 100;
    return previewSeedingOverview();
  },
  set_seeding_upload_limit: ({ bytesPerSecond }) => {
    if (
      bytesPerSecond !== null &&
      (typeof bytesPerSecond !== 'number' ||
        !Number.isInteger(bytesPerSecond) ||
        bytesPerSecond < 64 * 1024 ||
        bytesPerSecond > 1024 ** 3)
    ) {
      throw new Error('Choose an upload limit between 64 KiB/s and 1024 MiB/s, or remove the limit.');
    }
    previewUploadLimitBps = bytesPerSecond;
    return previewSeedingOverview();
  }
} satisfies Partial<PreviewHandlers>;
