export type PollTask = (isActive: () => boolean) => Promise<boolean | void>;

export function startPolling(task: PollTask, intervalMs: number | (() => number)): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async () => {
    timer = null;
    const keepPolling = await task(() => active).catch(() => true);
    if (!active || keepPolling === false) return;
    timer = setTimeout(tick, typeof intervalMs === 'number' ? intervalMs : intervalMs());
  };
  void tick();
  return () => {
    active = false;
    if (timer !== null) clearTimeout(timer);
  };
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
