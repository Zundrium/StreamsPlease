import { callBackend } from '$lib/backend/invoke';
import type { HdrFormat } from '$lib/player/hdr';

export class HdrDisplay {
  private pending?: Promise<void>;
  private readonly detect: () => Promise<HdrFormat[]>;
  formats = $state.raw<HdrFormat[] | null>();

  constructor(detect = () => callBackend('hdr_formats')) {
    this.detect = detect;
  }

  refresh = () => {
    this.pending ??= this.check().finally(() => { this.pending = undefined; });
    return this.pending;
  };

  private async check() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 2_000); });
    try {
      this.formats = await Promise.race([this.detect(), timeout]);
    } catch {
      this.formats = null;
    } finally {
      clearTimeout(timer);
    }
  }
}
