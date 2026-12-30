import type { Direction } from '$lib/app/remote/geometry';

const FIELD = 'input:not([readonly], [type="file"]), textarea:not([readonly])';

export class RemoteEditing {
  private active: HTMLElement | null = null;
  private opening = false;

  get busy(): boolean {
    return this.active !== null;
  }

  focused = (event: FocusEvent): void => {
    const { target } = event;
    if (target !== this.active) this.stop();
    if (!this.opening && target instanceof HTMLElement && target.matches(FIELD)) target.inputMode = 'none';
  };

  stop(): boolean {
    const element = this.active;
    this.active = null;
    element?.removeAttribute('data-remote-editing');
    if (element?.matches(FIELD)) element.inputMode = 'none';
    return element !== null;
  }

  // Returns whether OK was used to start or stop editing instead of activating the control.
  press(element: HTMLElement): boolean {
    const slider = element.matches('[role="slider"]');
    if (this.active === element) {
      this.stop();
      return slider;
    }
    if (!slider && !element.matches(FIELD)) return false;
    this.start(element, slider);
    return true;
  }

  private start(element: HTMLElement, slider: boolean): void {
    this.active = element;
    element.setAttribute('data-remote-editing', '');
    if (slider) return;
    this.opening = true;
    this.active = null;
    element.blur();
    element.inputMode = '';
    element.focus({ preventScroll: true });
    this.active = element;
    this.opening = false;
  }

  keeps(element: HTMLElement, direction: Direction): boolean {
    if (this.active !== element || direction === 'up' || direction === 'down') return false;
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return true;
    const { selectionStart, selectionEnd, value } = element;
    if (selectionStart === null) return false;
    return direction === 'left' ? selectionEnd !== 0 : selectionStart !== value.length;
  }
}
