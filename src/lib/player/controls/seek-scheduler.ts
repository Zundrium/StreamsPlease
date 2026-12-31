import { Generation } from '$lib/async/generation';

export type SeekSchedulerOptions = {
  perform: (target: number) => Promise<void>;
  canSeek: () => boolean;
  landingTimeoutMs: number;
  onError: (target: number, reason: unknown) => void;
  track?: (operation: Promise<void>) => Promise<void>;
};

export class SeekScheduler {
  private readonly options: SeekSchedulerOptions;
  private pending: number | null = null;
  private operation: Promise<void> | null = null;
  private landing: ReturnType<typeof setTimeout> | null = null;
  private readonly generation = new Generation();

  constructor(options: SeekSchedulerOptions) {
    this.options = options;
  }

  get pendingTarget(): number | null {
    return this.pending;
  }

  schedule(target: number): void {
    this.pending = target;
    this.flush();
  }

  landed = (): void => {
    this.clearLanding();
    this.flush();
  };

  invalidate(): void {
    this.generation.next();
    this.pending = null;
    this.clearLanding();
  }

  private clearLanding(): void {
    if (this.landing !== null) clearTimeout(this.landing);
    this.landing = null;
  }

  private flush(): void {
    if (this.operation || this.landing !== null || this.pending === null || !this.options.canSeek()) return;
    const target = this.pending;
    this.pending = null;
    this.landing = setTimeout(this.landed, this.options.landingTimeoutMs);
    const run = this.perform(target, this.generation.current);
    const operation = this.options.track ? this.options.track(run) : run;
    this.operation = operation;
    const finish = () => this.finish(operation);
    operation.then(finish, finish);
  }

  private finish(operation: Promise<void>): void {
    if (this.operation !== operation) return;
    this.operation = null;
    this.flush();
  }

  private async perform(target: number, generation: number): Promise<void> {
    try {
      await this.options.perform(target);
    } catch (reason) {
      if (!this.generation.isCurrent(generation)) return;
      this.clearLanding();
      this.options.onError(target, reason);
    }
  }
}
