type Settled = { response: number; settled: number; longTasks: number };

interface Window {
  probe: Probe;
}

class Probe {
  private readonly quietMs = 500;
  private readonly changes = new MutationObserver(records => this.changed(records.length));
  private readonly tasks: PerformanceEntry[] = [];
  private target = '.card-open-button';
  private gone = true;
  private painting = false;
  private armed = 0;
  private inputAt = 0;
  private responseAt = 0;
  private changedAt = 0;
  private paintedAt = 0;
  private before: Element | null = null;
  moved = false;
  mutations = 0;
  targetAt = 0;

  constructor() {
    new PerformanceObserver(list => this.tasks.push(...list.getEntries())).observe({ type: 'longtask', buffered: true });
    window.addEventListener('keydown', this.pressed, { capture: true });
    this.observe(true);
  }

  observe(active: boolean) {
    this.changes.disconnect();
    this.mutations = 0;
    if (active) {
      this.changes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    }
  }

  arm(target = '') {
    this.armed++;
    this.target = target;
    this.gone = !target || !document.querySelector(target);
    this.inputAt = this.responseAt = this.targetAt = this.changedAt = this.paintedAt = 0;
    this.moved = false;
  }

  private pressed = (event: KeyboardEvent) => {
    if (this.inputAt) return;
    this.inputAt = event.timeStamp;
    this.before = document.activeElement;
    requestAnimationFrame(() => this.afterFrame(() => {
      this.responseAt = performance.now();
      this.moved = document.activeElement !== this.before;
    }));
  };

  private afterFrame(run: () => void) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = run;
    port2.postMessage(null);
  }

  private changed(count: number) {
    this.mutations += count;
    this.changedAt = performance.now();
    const found = !this.target || document.querySelector(this.target) !== null;
    this.gone ||= !found;
    if (this.painting) return;
    this.painting = true;
    requestAnimationFrame(() => {
      this.painting = false;
      const { armed } = this;
      const ready = this.gone && this.target && document.querySelector(this.target);
      this.afterFrame(() => this.painted(Boolean(ready) && armed === this.armed));
    });
  }

  private painted(ready: boolean) {
    this.paintedAt = performance.now();
    if (ready) this.targetAt ||= this.paintedAt;
  }

  private get lastActivity() {
    const last = this.tasks.at(-1);
    return Math.max(this.inputAt, this.responseAt, this.changedAt, last ? last.startTime + last.duration : 0);
  }

  private async until(done: () => boolean, action: string) {
    const deadline = performance.now() + 30_000;
    while (!done()) {
      if (performance.now() > deadline) throw new Error(`The page did not ${action} within 30 seconds.`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  idle() {
    return this.until(() => performance.now() - this.lastActivity > this.quietMs, 'settle');
  }

  private longTasks() {
    return this.tasks.filter(task => task.startTime + task.duration > this.inputAt)
      .reduce((total, task) => total + task.duration, 0);
  }

  async settled(): Promise<Settled> {
    await this.until(() => this.responseAt > 0 || !this.before, 'answer the key press');
    if (this.target) await this.appeared();
    await this.idle();
    return {
      response: this.responseAt - this.inputAt,
      settled: Math.max(this.responseAt, this.paintedAt) - this.inputAt,
      longTasks: this.longTasks()
    };
  }

  async response() {
    await this.until(() => this.responseAt > 0, 'answer the key press');
    return this.responseAt - this.inputAt;
  }

  async appeared() {
    await this.until(() => this.targetAt > 0, `show ${this.target}`);
    return { shown: this.targetAt - this.inputAt, longTasks: this.longTasks() };
  }
}

window.probe = new Probe();
