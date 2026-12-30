import { nearest, nearestAhead, sideGap, type Box, type Direction } from '$lib/app/remote/geometry';
import { inView, Places, scrollToCenter, targetsIn, topLayer } from '$lib/app/remote/targets';

const SELECTED = '[aria-selected="true"], [aria-checked="true"]';
const FAR = 0.35;
const PAGE = 0.6;
const REMEMBERED = 10;

const boxOf = (element: Element) => (element.closest('[data-remote-seek]') ?? element).getBoundingClientRect();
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

  focus(element: HTMLElement): void {
    const sticky = new Places(topLayer()).of(element).sticky;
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
    const targets = targetsIn(layer).filter(target => target !== from);
    const places = new Places(layer);
    const { scroller } = places.of(from);
    const target = this.beside(from, targets, places, direction);
    if (this.scrollFirst(scroller, target, direction)) return;
    const next = target ?? this.outside(from, targets, places, direction);
    if (next) this.focus(this.selectedIn(next, from));
  }

  private pick(from: Element, targets: HTMLElement[], direction: Direction): HTMLElement | undefined {
    const vertical = direction === 'up' || direction === 'down';
    const lines = targets.map(target => (vertical && target.closest('[data-remote-line]')) || target);
    const line = lines[nearestAhead(boxOf(from), lines.map(boxOf), direction)];
    const choices = targets.filter((_, index) => lines[index] === line);
    return choices[nearest(boxOf(from), choices.map(boxOf))];
  }

  private beside(from: Element, targets: HTMLElement[], places: Places, direction: Direction) {
    const { scroller, sticky } = places.of(from);
    const pinnedTop = sticky && boxOf(from).top < boxOf(scroller).top + boxOf(scroller).height / 2;
    if (pinnedTop && direction === 'up') return;
    const near = targets.filter(target => {
      const place = places.of(target);
      return target.closest('[data-remote-float]') || (place.scroller === scroller && place.sticky === (sticky && place.sticky));
    });
    return this.pick(from, this.aligned(from, near, direction), direction);
  }

  private aligned(from: Element, targets: HTMLElement[], direction: Direction): HTMLElement[] {
    if (direction === 'up' || direction === 'down') return targets;
    return targets.filter(target => sideGap(boxOf(from), boxOf(target), direction) === 0);
  }

  private outside(from: Element, targets: HTMLElement[], places: Places, direction: Direction) {
    const { scroller } = places.of(from);
    const sticky = targets.filter(target => places.of(target).sticky && places.of(target).scroller === scroller);
    const others = targets.filter(target => places.of(target).scroller !== scroller || scroller === topLayer());
    return this.pick(from, sticky, direction) ?? this.pick(from, this.aligned(scroller, others, direction), direction);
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
