import { nearest, type Box, type Direction } from '$lib/app/remote/geometry';
import { Search } from '$lib/app/remote/search';
import { boxOf, inView, Places, scrollToCenter, targetsIn, topLayer } from '$lib/app/remote/targets';

const SELECTED = '[aria-selected="true"], [aria-checked="true"]';
const FAR = 0.35;
const PAGE = 0.6;
const REMEMBERED = 10;

const labelOf = (element: Element) => element.getAttribute('aria-label') || element.textContent?.trim() || '';

export class RemoteFocus {
  private last: Box | null = null;
  private trail: string[] = [];
  private scrolledAway = false;

  get current(): HTMLElement | null {
    const { activeElement } = document;
    return activeElement instanceof HTMLElement && activeElement !== document.body &&
      !activeElement.matches('[data-remote-skip]') ? activeElement : null;
  }

  focus(element: HTMLElement, places = new Places(topLayer())): void {
    const { sticky } = places.of(element);
    element.focus({ preventScroll: true });
    if (this.current !== element) return;
    this.scrolledAway = false;
    if (!sticky) scrollToCenter(element);
    this.last = boxOf(element);
  }

  keepInView(): void {
    const { current } = this;
    if (!current || this.scrolledAway || inView(current)) return;
    if (!new Places(topLayer()).of(current).sticky) scrollToCenter(current);
  }

  remember(element: Element): void {
    this.last = boxOf(element);
    if (element.matches('[role="tab"]')) return;
    this.trail = [...this.trail, labelOf(element)].slice(-REMEMBERED);
  }

  move(direction: Direction): void {
    const layer = topLayer();
    const from = this.current;
    if (!from || !layer.contains(from)) return this.restore();
    const search = new Search(from, layer, direction);
    const target = search.beside();
    if (this.scrollFirst(search.scroller, target, direction)) return;
    const next = target ?? search.outside();
    if (next) this.focus(this.selectedIn(next, from), search.places);
  }

  private scrollFirst(scroller: Element, target: HTMLElement | undefined, direction: Direction): boolean {
    if (direction === 'left' || direction === 'right') return false;
    const area = boxOf(scroller);
    if (target) {
      const box = boxOf(target);
      const beyond = direction === 'down' ? box.top - area.bottom : area.top - box.bottom;
      if (beyond < area.height * FAR) return false;
    }
    const before = scroller.scrollTop;
    scroller.scrollBy({ top: (direction === 'down' ? PAGE : -PAGE) * area.height, behavior: 'instant' });
    const moved = Math.abs(scroller.scrollTop - before) > 1;
    this.scrolledAway ||= moved;
    return moved;
  }

  private selectedIn(target: HTMLElement, from: Element): HTMLElement {
    const group = target.closest('[role="tablist"], [role="radiogroup"]');
    if (!group || group.contains(from)) return target;
    return group.querySelector<HTMLElement>(SELECTED) ?? target;
  }

  restore(): void {
    const targets = targetsIn(topLayer());
    const target = this.remembered(targets) ?? this.closest(targets);
    if (target) this.focus(target);
  }

  private remembered(targets: HTMLElement[]): HTMLElement | undefined {
    const labels = targets.map(labelOf);
    const step = this.trail.findLastIndex(label => labels.includes(label));
    if (step < 0) return;
    const target = targets[labels.indexOf(this.trail[step])];
    this.trail = this.trail.slice(0, step);
    return target;
  }

  private closest(targets: HTMLElement[]): HTMLElement | undefined {
    if (!this.last) return targets.find(target => target.matches('[role="tab"][aria-selected="true"]')) ?? targets[0];
    const visible = targets.filter(target => boxOf(target).bottom > 0 && boxOf(target).top < window.innerHeight);
    const content = visible.filter(target => !target.closest('.app-bar'));
    const choices = content.length ? content : visible;
    return choices[nearest(this.last, choices.map(boxOf))] ?? targets[0];
  }
}
