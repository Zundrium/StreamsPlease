const TEXT_REVEAL_DURATION_MS = 360;

export function mediaRevealReady(key: () => string) {
  let revealed = $state('');
  $effect(() => {
    const current = key();
    if (!current) {
      revealed = '';
      return;
    }
    const timer = window.setTimeout(() => (revealed = current), TEXT_REVEAL_DURATION_MS);
    return () => window.clearTimeout(timer);
  });
  return () => Boolean(revealed && key() === revealed);
}
