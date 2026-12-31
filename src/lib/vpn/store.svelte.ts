import { createContext } from 'svelte';
import { Generation } from '$lib/async/generation';
import { callBackend, type BackendCall } from '$lib/backend/invoke';
import { errorMessage } from '$lib/shared/errors';
import type { VpnDraft, VpnStatus } from '$lib/vpn/types';

export class VpnStore {
  status = $state.raw<VpnStatus | null>(null);
  busy = $state(false);
  switching = $state(false);
  loadError = $state('');
  readonly configured = $derived(Boolean(this.status?.name));
  readonly damaged = $derived(Boolean(this.status?.error) && !this.configured);
  readonly label = $derived.by(() => {
    const { status } = this;
    if (this.switching) return 'Switching…';
    if (status?.connection === 'connected') return 'Connected';
    if (status?.connection === 'connecting') return status.error ? 'Not connected' : 'Connecting';
    return status?.connection === 'blocked' ? 'Torrents are blocked' : 'Off';
  });
  private readonly requests = new Generation();
  private readonly call: BackendCall;

  private readonly onSwitched: () => void;

  constructor(onSwitched: () => void = () => undefined, call: BackendCall = callBackend) {
    this.onSwitched = onSwitched;
    this.call = call;
  }

  readonly load = async (): Promise<void> => {
    if (this.busy) return;
    const request = this.requests.next();
    try {
      const status = await this.call('vpn_status');
      if (!this.requests.isCurrent(request)) return;
      this.status = status;
      this.loadError = '';
    } catch (reason) {
      if (this.requests.isCurrent(request)) this.loadError = errorMessage(reason);
    }
  };

  readonly set = (draft: VpnDraft): Promise<boolean> => this.change(() => this.call('vpn_set', { draft }));
  readonly choose = async (): Promise<VpnDraft | null> => {
    this.busy = true;
    try {
      return await this.call('vpn_choose');
    } finally {
      this.busy = false;
    }
  };
  readonly enable = (enabled: boolean): Promise<boolean> => this.change(() => this.call('vpn_enable', { enabled }));
  readonly remove = (): Promise<boolean> => this.change(() => this.call('vpn_remove'));
  readonly copy = (device: string): Promise<boolean> => this.change(() => this.call('device_vpn_copy', { device }));

  readonly retry = (): Promise<boolean> => this.enable(this.status?.enabled ?? false);

  private async change(run: () => Promise<VpnStatus>): Promise<boolean> {
    this.busy = this.switching = true;
    this.requests.next();
    try {
      this.status = await run();
      this.loadError = '';
    } catch (reason) {
      this.busy = this.switching = false;
      void this.load();
      throw reason;
    }
    this.busy = this.switching = false;
    this.onSwitched();
    return true;
  }
}

export const [getVpn, setVpn] = createContext<VpnStore>();
