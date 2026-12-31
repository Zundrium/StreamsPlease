export class Held<T> {
  private readonly paused: () => boolean;
  private readonly read: () => T;
  private last?: { value: T };
  readonly current: T = $derived.by(() => {
    if (!this.paused() || !this.last) this.last = { value: this.read() };
    return this.last.value;
  });

  constructor(paused: () => boolean, read: () => T) {
    this.paused = paused;
    this.read = read;
  }
}
