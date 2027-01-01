const samples = [
  [0, 0, 0, 0, 0],
  [3, 2, 0, 0, 0],
  [7, 4, 0, 0, 0],
  [11, 5, 1, 0, 0],
  [13, 3, 3, 0, 0],
  [15, 5, 5, 0.02, 16],
  [16, 5, 4, 0.04, 64],
  [19, 3, 7, 0.08, 144],
  [23, 3, 9, 0.14, 288],
  [25, 4, 8, 0.1, 400],
  [28, 4, 11, 0.19, 592],
  [31, 5, 13, 0.32, 912],
  [35, 3, 15, 1.25, 2192]
];

export function loadingSample(elapsed: number, mode: string | null) {
  if (mode !== 'demo' && mode !== 'waiting') return;
  const entry = samples[mode === 'waiting' ? 0 : Math.floor(elapsed)];
  if (!entry) return;
  const [seen_peers, connecting_peers, peers, mbps, kib] = entry;
  const fetched_bytes = kib * 1024;
  return {
    verified: Math.floor(kib / 128) * 128 * 1024,
    live: { peers, connecting_peers, seen_peers, fetched_bytes, download_speed: { mbps } }
  };
}
