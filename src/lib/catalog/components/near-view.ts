const SCROLLER = '.overflow-y-auto';
const HIDDEN = '[data-kept-page="hidden"]';
const MARGIN = '100% 0px';

type Watch = { observer: IntersectionObserver; cards: Map<Element, () => void> };

const watches = new WeakMap<Element, Watch>();

function reveal(entries: IntersectionObserverEntry[], { observer, cards }: Watch) {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    if (target.closest(HIDDEN)) {
      observer.observe(target);
      continue;
    }
    cards.get(target)?.();
    cards.delete(target);
  }
}

function createWatch(root: Element | null): Watch {
  const watch: Watch = {
    cards: new Map(),
    observer: new IntersectionObserver(entries => reveal(entries, watch), { root, rootMargin: MARGIN })
  };
  if (root) watches.set(root, watch);
  return watch;
}

export function whenNear(card: Element, show: () => void): () => void {
  const root = card.closest(SCROLLER);
  const { observer, cards } = (root && watches.get(root)) ?? createWatch(root);
  cards.set(card, show);
  observer.observe(card);
  return () => {
    observer.unobserve(card);
    cards.delete(card);
  };
}
