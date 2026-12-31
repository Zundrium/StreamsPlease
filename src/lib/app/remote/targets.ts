const TARGETS = 'a[href], button, input, select, textarea, summary, [role="slider"]';
const UNAVAILABLE = ':disabled, [data-disabled], [data-remote-skip]';
const LAYERS = ['dialog[open]', '[data-remote-layer]', '[role="dialog"][aria-modal="true"]'];

type Place = { scroller: Element; sticky: boolean };

export const boxOf = (element: Element): DOMRect =>
  (element.closest('[data-remote-seek], .card-waiting') ?? element).getBoundingClientRect();

const waitingCard = (element: Element) => element.closest('.card-waiting') ?? element;

export function topLayer(): Element {
  for (const selector of LAYERS) {
    const layer = [...document.querySelectorAll(selector)].at(-1);
    if (layer) return layer;
  }
  return document.body;
}

export function reachable(element: HTMLElement): boolean {
  if (element.matches(UNAVAILABLE) || element.closest('[inert]')) return false;
  const shown = waitingCard(element);
  return shown.checkVisibility({ visibilityProperty: true }) && shown.getBoundingClientRect().width > 0;
}

export function controlsIn(layer: Element): HTMLElement[] {
  return [...layer.querySelectorAll<HTMLElement>(TARGETS)].filter(control => !control.closest('[data-kept-page="hidden"]'));
}

export function targetsIn(layer: Element): HTMLElement[] {
  return controlsIn(layer).filter(reachable);
}

export function scrolls(element: Element): boolean {
  const { overflowX, overflowY } = getComputedStyle(element);
  return [overflowX, overflowY].some(value => value === 'auto' || value === 'scroll');
}

export class Boxes {
  private readonly known = new Map<Element, DOMRect>();

  readonly of = (element: Element): DOMRect => {
    const known = this.known.get(element);
    if (known) return known;
    const box = boxOf(element);
    this.known.set(element, box);
    return box;
  };
}

export class Places {
  readonly layer: Element;
  private readonly known = new Map<Element, Place>();

  constructor(layer: Element) {
    this.layer = layer;
  }

  of(element: Element): Place {
    return this.find(waitingCard(element).parentElement);
  }

  private find(element: Element | null): Place {
    if (!element || element === this.layer) return { scroller: this.layer, sticky: false };
    const known = this.known.get(element);
    if (known) return known;
    const place = this.measure(element);
    this.known.set(element, place);
    return place;
  }

  private measure(element: Element): Place {
    const { position } = getComputedStyle(element);
    if (position === 'fixed') return { scroller: this.layer, sticky: false };
    if (scrolls(element)) return { scroller: element, sticky: false };
    const parent = this.find(element.parentElement);
    return position === 'sticky' ? { ...parent, sticky: true } : parent;
  }
}

export function inView(element: Element): boolean {
  const box = element.getBoundingClientRect();
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (!scrolls(parent)) continue;
    const area = parent.getBoundingClientRect();
    if (box.top < area.top - 1 || box.bottom > area.bottom + 1) return false;
  }
  return true;
}

export function scrollToCenter(element: HTMLElement): void {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (!scrolls(parent)) continue;
    const area = parent.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const top = area.top + (parent.querySelector(':scope > [data-slot="context-toolbar"]')?.clientHeight ?? 0);
    parent.scrollTop += box.height > area.bottom - top ? box.top - top : (box.top + box.bottom - top - area.bottom) / 2;
    if (box.left < area.left || box.right > area.right) {
      parent.scrollLeft += (box.left + box.right - area.left - area.right) / 2;
    }
  }
}
