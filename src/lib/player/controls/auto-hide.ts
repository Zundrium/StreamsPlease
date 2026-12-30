export const CONTROL_AUTO_HIDE_MS = 5_000;
export type ControlState = 'initial' | 'active' | 'hidden';

export class ControlVisibility {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly change: (state: ControlState) => void;
  private readonly canHide: () => boolean;

  constructor(change: (state: ControlState) => void, canHide: () => boolean) {
    this.change = change;
    this.canHide = canHide;
  }

  reveal(state: Exclude<ControlState, 'hidden'> = 'active') {
    this.cancel();
    this.change(state);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.hide();
    }, CONTROL_AUTO_HIDE_MS);
  }

  hide() {
    if (!this.canHide()) return;
    this.cancel();
    this.change('hidden');
  }

  reset() {
    this.cancel();
    this.change('initial');
  }

  cancel() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
