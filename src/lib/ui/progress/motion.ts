import { isTelevision } from '$lib/backend/invoke';

export type ProgressFrame = { value: number; remaining: number; percent: number };

const REVEAL_DELAY_MS = 110;
const REVEAL_DURATION_MS = 920;
const UPDATE_DURATION_MS = 420;

export function progressFrame(from: ProgressFrame, to: ProgressFrame, fraction: number): ProgressFrame {
  if (fraction <= 0) return from;
  if (fraction >= 1) return to;
  const eased = 1 - (1 - fraction) ** 4;
  const between = (start: number, end: number) => start + (end - start) * eased;
  return {
    value: Math.round(between(from.value, to.value)),
    remaining: Math.round(between(from.remaining, to.remaining)),
    percent: between(from.percent, to.percent)
  };
}

type Display = (value: ProgressFrame) => void;

export function animateProgress(from: ProgressFrame, to: ProgressFrame, first: boolean, display: Display) {
  let frame = window.requestAnimationFrame(time => {
    if (isTelevision() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return display(to);
    const start = time + (first ? REVEAL_DELAY_MS : 0);
    const duration = first ? REVEAL_DURATION_MS : UPDATE_DURATION_MS;
    const animate = (now: number) => {
      const fraction = (now - start) / duration;
      display(progressFrame(from, to, fraction));
      if (fraction < 1) frame = window.requestAnimationFrame(animate);
    };
    animate(time);
  });
  return () => window.cancelAnimationFrame(frame);
}
