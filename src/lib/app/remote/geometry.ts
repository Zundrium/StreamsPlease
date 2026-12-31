export type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
export type Direction = 'up' | 'down' | 'left' | 'right';

const SHIFT_WEIGHT = 0.1;

function facingDown(box: Box, direction: Direction): Box {
  const { left, top, right, bottom } = box;
  if (direction === 'down') return box;
  if (direction === 'up') return { left, right, top: -bottom, bottom: -top };
  if (direction === 'right') return { left: top, right: bottom, top: left, bottom: right };
  return { left: top, right: bottom, top: -right, bottom: -left };
}

const middle = (start: number, end: number) => (start + end) / 2;

export function sideGap(from: Box, to: Box, direction: Direction): number {
  const a = facingDown(from, direction);
  const b = facingDown(to, direction);
  return Math.max(0, b.left - a.right, a.left - b.right);
}

function cost(from: Box, to: Box, direction: Direction): number {
  const a = facingDown(from, direction);
  const b = facingDown(to, direction);
  const ahead = middle(b.top, b.bottom) - middle(a.top, a.bottom);
  const shift = Math.abs(middle(b.left, b.right) - middle(a.left, a.right));
  const gap = b.top - a.bottom;
  if (ahead <= 1 || (gap < -1 && ahead < shift)) return Infinity;
  const main = gap < -1 ? ahead * SHIFT_WEIGHT : gap;
  return main + shift * SHIFT_WEIGHT + sideGap(from, to, direction);
}

export function rankAhead(from: Box, boxes: Box[], direction: Direction): number[] {
  const costs = boxes.map(box => cost(from, box, direction));
  return [...costs.keys()].filter(index => Number.isFinite(costs[index])).sort((a, b) => costs[a] - costs[b]);
}

export function nearestAhead(from: Box, boxes: Box[], direction: Direction): number {
  return rankAhead(from, boxes, direction)[0] ?? -1;
}

export function nearest(from: Box, boxes: Box[]): number {
  const distance = (box: Box) => Math.hypot(
    middle(box.left, box.right) - middle(from.left, from.right), middle(box.top, box.bottom) - middle(from.top, from.bottom)
  );
  const distances = boxes.map(distance);
  return distances.indexOf(Math.min(...distances));
}
