import { delay } from '$lib/async/polling';
import { Generation } from '$lib/async/generation';
import type { BackendCall } from '$lib/backend/command-contract';
import { errorMessage } from '$lib/shared/errors';
import type { LinkedDevice } from '$lib/sync/types';
import type { ProviderConfigStore } from '$lib/torrent/provider-config.svelte';
import type { ProviderOffer } from '$lib/torrent/types';

const ATTEMPTS = 5;
const RETRY_MS = 2_000;

export class ProviderPrompt {
  device = $state.raw<LinkedDevice | null>(null);
  offer = $state.raw<ProviderOffer | null>(null);
  phase = $state<'ask' | 'copying' | 'failed' | 'done'>('ask');
  error = $state('');
  readonly waiting: boolean = $derived.by(() =>
    this.offer !== null && (this.phase === 'copying' || this.phase === 'done' || !this.store.config));
  private readonly requests = new Generation();
  private readonly store: ProviderConfigStore;
  private readonly call: BackendCall;
  private readonly pause: () => Promise<void>;

  constructor(store: ProviderConfigStore, call: BackendCall, pause = () => delay(RETRY_MS)) {
    this.store = store;
    this.call = call;
    this.pause = pause;
  }

  async ask(device: LinkedDevice): Promise<void> {
    if (this.phase === 'copying') return;
    this.dismiss();
    const request = this.requests.next();
    await this.store.ready();
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await this.pause();
      if (!this.requests.isCurrent(request) || this.store.config || this.store.loadError) return;
      const offer = await this.call('device_provider_offer', { device: device.id }).catch(() => undefined);
      if (offer !== undefined) return this.show(request, device, offer);
    }
  }

  private show(request: number, device: LinkedDevice, offer: ProviderOffer | null): void {
    if (!this.requests.isCurrent(request)) return;
    this.device = device;
    this.offer = offer;
  }

  async copy(): Promise<void> {
    if (!this.device || this.phase === 'copying') return;
    this.phase = 'copying';
    this.error = '';
    try {
      await this.store.copy(this.device.id);
      this.phase = 'done';
    } catch (reason) {
      this.error = errorMessage(reason);
      this.phase = 'failed';
    }
  }

  dismiss(): void {
    if (this.phase === 'copying') return;
    this.requests.next();
    this.device = this.offer = null;
    this.phase = 'ask';
    this.error = '';
  }
}
