import { flushSync } from 'svelte';

const SCROLLER = '.overflow-y-auto';
const HIDDEN = '[data-kept-page="hidden"]';
const MARGIN = '100% 0px';
const FRAME_BUDGET_MS = 8;

const lists = new WeakMap<Element, NearCards>();

const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;

class NearCards {
  private readonly root: Element | null;
  private readonly observer: IntersectionObserver;
  private readonly cards = new Map<Element, () => void>();
  private readonly near = new Set<Element>();
  private frame = 0;

  constructor(root: Element | null) {
    this.root = root;
    this.observer = new IntersectionObserver(this.update, { root, rootMargin: MARGIN });
  }

  watch(card: Element, show: () => void): () => void {
    this.cards.set(card, show);
    this.observer.observe(card);
    return () => this.forget(card);
  }

  private forget(card: Element) {
    this.observer.unobserve(card);
    this.cards.delete(card);
    this.near.delete(card);
  }

  private update = (entries: IntersectionObserverEntry[]) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && this.cards.has(target)) this.near.add(target);
      else this.near.delete(target);
    }
    this.schedule();
  };

  private schedule() {
    if (this.near.size) this.frame ||= requestAnimationFrame(() => setTimeout(this.showNearest));
  }

  private showNearest = () => {
    this.frame = 0;
    const deadline = performance.now() + FRAME_BUDGET_MS;
    for (const card of this.nearestFirst()) {
      const show = this.cards.get(card);
      this.forget(card);
      if (show) flushSync(show);
      if (performance.now() >= deadline) break;
    }
    this.schedule();
  };

  private nearestFirst(): Element[] {
    if (this.root?.closest(HIDDEN)) return [];
    const { activeElement, documentElement } = document;
    const area = this.root ?? documentElement;
    const start = middle((area.contains(activeElement) ? activeElement! : area).getBoundingClientRect());
    const distances = new Map([...this.near].map(card => [card, Math.abs(middle(card.getBoundingClientRect()) - start)]));
    return [...this.near].sort((left, right) => distances.get(left)! - distances.get(right)!);
  }
}

export function whenNear(card: Element, show: () => void): () => void {
  const root = card.closest(SCROLLER);
  const key = root ?? document.documentElement;
  const list = lists.get(key) ?? new NearCards(root);
  lists.set(key, list);
  return list.watch(card, show);
}
