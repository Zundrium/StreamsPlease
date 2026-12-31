import { delay } from '$lib/async/polling';
import { Generation } from '$lib/async/generation';
import type { BackendCall } from '$lib/backend/command-contract';
import { errorMessage } from '$lib/shared/errors';
import type { LinkedDevice } from '$lib/sync/types';
import type { ProviderConfigStore } from '$lib/torrent/provider-config.svelte';
import type { ProviderOffer } from '$lib/torrent/types';
import type { VpnStore } from '$lib/vpn/store.svelte';
import type { VpnOffer } from '$lib/vpn/types';

const ATTEMPTS = 5;
const RETRY_MS = 2_000;

type Offers = { providers: ProviderOffer | null; vpn: VpnOffer | null };

export class ProviderPrompt {
  device = $state.raw<LinkedDevice | null>(null);
  offer = $state.raw<ProviderOffer | null>(null);
  vpnOffer = $state.raw<VpnOffer | null>(null);
  useProviders = $state(true);
  useVpn = $state(true);
  phase = $state<'ask' | 'copying' | 'failed' | 'done'>('ask');
  error = $state('');
  readonly waiting: boolean = $derived.by(() => {
    if (!this.offer && !this.vpnOffer) return false;
    if (this.phase === 'copying' || this.phase === 'done') return true;
    return Boolean((this.offer && !this.store.config) || (this.vpnOffer && !this.vpn.configured));
  });
  private readonly requests = new Generation();
  private readonly store: ProviderConfigStore;
  private readonly vpn: VpnStore;
  private readonly call: BackendCall;
  private readonly pause: () => Promise<void>;

  constructor(store: ProviderConfigStore, vpn: VpnStore, call: BackendCall, pause = () => delay(RETRY_MS)) {
    this.store = store;
    this.vpn = vpn;
    this.call = call;
    this.pause = pause;
  }

  private get needsProviders(): boolean {
    return !this.store.config && !this.store.loadError;
  }

  private get needsVpn(): boolean {
    return this.vpn.status !== null && !this.vpn.configured;
  }

  async ask(device: LinkedDevice): Promise<void> {
    if (this.phase === 'copying') return;
    this.dismiss();
    const request = this.requests.next();
    await Promise.all([this.store.ready(), this.vpn.load()]);
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await this.pause();
      if (!this.requests.isCurrent(request) || !(this.needsProviders || this.needsVpn)) return;
      const offers = await this.request(device.id);
      if (offers) return this.show(request, device, offers);
    }
  }

  private async request(device: string): Promise<Offers | null> {
    const providers = this.needsProviders
      ? await this.call('device_provider_offer', { device }).catch(() => undefined) : null;
    if (providers === undefined) return null;
    const vpn = this.needsVpn ? await this.call('device_vpn_offer', { device }).catch(() => undefined) : null;
    // A device without this feature can still share its providers.
    if (vpn === undefined && !providers) return null;
    return { providers, vpn: vpn ?? null };
  }

  private show(request: number, device: LinkedDevice, { providers, vpn }: Offers): void {
    if (!this.requests.isCurrent(request)) return;
    this.device = device;
    this.offer = providers;
    this.vpnOffer = vpn;
  }

  async copy(): Promise<void> {
    if (!this.device || this.phase === 'copying') return;
    const { id } = this.device;
    this.phase = 'copying';
    this.error = '';
    try {
      if (this.offer && this.useProviders && !this.store.config) await this.store.copy(id);
      if (this.vpnOffer && this.useVpn && !this.vpn.configured) await this.vpn.copy(id);
      this.phase = 'done';
    } catch (reason) {
      this.error = errorMessage(reason);
      this.phase = 'failed';
    }
  }

  dismiss(): void {
    if (this.phase === 'copying') return;
    this.requests.next();
    this.device = this.offer = this.vpnOffer = null;
    this.useProviders = this.useVpn = true;
    this.phase = 'ask';
    this.error = '';
  }
}
