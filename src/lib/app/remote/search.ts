import { nearest, rankAhead, sideGap, type Direction } from '$lib/app/remote/geometry';
import { Boxes, controlsIn, Places, reachable } from '$lib/app/remote/targets';

type Accept = (target: HTMLElement) => boolean;

export class Search {
  readonly places: Places;
  readonly scroller: Element;
  private readonly from: HTMLElement;
  private readonly direction: Direction;
  private readonly vertical: boolean;
  private readonly sticky: boolean;
  private readonly boxes = new Boxes();
  private readonly controls: HTMLElement[];

  constructor(from: HTMLElement, layer: Element, direction: Direction) {
    this.from = from;
    this.direction = direction;
    this.vertical = direction === 'up' || direction === 'down';
    this.places = new Places(layer);
    this.controls = controlsIn(layer).filter(control => control !== from);
    ({ scroller: this.scroller, sticky: this.sticky } = this.places.of(from));
  }

  beside(): HTMLElement | undefined {
    if (this.sticky && this.direction === 'up' && this.pinnedTop) return;
    return this.pick(this.aligned(this.from), target => {
      const place = this.places.of(target);
      return target.closest('[data-remote-float]') !== null ||
        (place.scroller === this.scroller && place.sticky === (this.sticky && place.sticky));
    });
  }

  outside(): HTMLElement | undefined {
    const { places, scroller } = this;
    return this.pick(this.controls, target => places.of(target).sticky && places.of(target).scroller === scroller) ??
      this.pick(this.aligned(scroller), target => places.of(target).scroller !== scroller || scroller === places.layer);
  }

  private get pinnedTop(): boolean {
    const area = this.boxes.of(this.scroller);
    return this.boxes.of(this.from).top < area.top + area.height / 2;
  }

  private aligned(origin: Element): HTMLElement[] {
    const { boxes, direction } = this;
    if (this.vertical) return this.controls;
    return this.controls.filter(target => sideGap(boxes.of(origin), boxes.of(target), direction) === 0);
  }

  private pick(targets: HTMLElement[], accept: Accept): HTMLElement | undefined {
    const { boxes, vertical } = this;
    const from = boxes.of(this.from);
    const usable: Accept = target => reachable(target) && accept(target);
    const lines = targets.map(target => (vertical && target.closest('[data-remote-line]')) || target);
    const best = rankAhead(from, lines.map(boxes.of), this.direction).find(index => usable(targets[index]));
    if (best === undefined) return;
    const choices = targets.filter((target, index) => lines[index] === lines[best] && usable(target));
    return choices[nearest(from, choices.map(boxes.of))];
  }
}
