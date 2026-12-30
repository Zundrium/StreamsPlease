import { createContext } from 'svelte';
import { Generation } from '$lib/async/generation';
import { callBackend, onProviderConfigChanged, type BackendCall } from '$lib/backend/invoke';
import { errorMessage } from '$lib/shared/errors';
import { pageOwner } from '$lib/torrent/page-owner';
import type { ProviderConfig } from '$lib/torrent/types';

type Listen = (receive: () => void) => Promise<() => void>;

function identity(config: ProviderConfig | null): string {
  return config ? JSON.stringify([config.url, config.file, config.providers]) : '';
}

export class ProviderConfigStore {
  private readonly call: BackendCall;
  private readonly listen: Listen;
  private readonly onChanged: () => void;
  private readonly requests = new Generation();
  private markLoaded = () => {};
  private readonly loaded = new Promise<void>((resolve) => { this.markLoaded = resolve; });
  private known = false;
  config = $state.raw<ProviderConfig | null>(null);
  loading = $state(true);
  busy = $state(false);
  loadError = $state('');
  revision = $state(0);
  readonly providers = $derived(this.config?.providers ?? []);
  readonly name = $derived(this.config?.name ?? '');
  readonly error = $derived(this.config?.error || this.loadError);

  constructor(onChanged: () => void, call: BackendCall = callBackend, listen: Listen = onProviderConfigChanged) {
    this.onChanged = onChanged;
    this.call = call;
    this.listen = listen;
  }

  readonly ready = (): Promise<void> => this.loaded;

  readonly connect = (): (() => void) => {
    let closed = false;
    let stop = () => {};
    void this.listen(() => void this.load()).then((unlisten) => {
      if (closed) unlisten();
      else stop = unlisten;
    }, () => undefined).then(() => closed ? undefined : this.load());
    return () => {
      closed = true;
      stop();
    };
  };

  readonly load = async (): Promise<void> => {
    const request = this.requests.next();
    try {
      const config = await this.call('provider_config');
      if (this.requests.isCurrent(request)) this.accept(config);
    } catch (reason) {
      if (this.requests.isCurrent(request)) this.loadError = errorMessage(reason);
    } finally {
      if (this.requests.isCurrent(request)) this.finish();
    }
  };

  readonly set = (url: string): Promise<boolean> => this.change(() => this.call('provider_config_set', { url: url.trim() }));
  readonly choose = (): Promise<boolean> =>
    this.change(async () => await this.call('provider_config_choose') ?? undefined);
  readonly canChoose = (): Promise<boolean> => this.call('provider_config_can_choose');
  readonly copy = (device: string): Promise<boolean> => this.change(() => this.call('device_provider_copy', { device }));
  readonly refresh = (): Promise<boolean> => this.change(() => this.call('provider_config_refresh'));
  readonly remove = (): Promise<boolean> => this.change(() => this.call('provider_config_remove'));

  readonly label = (id?: string): string =>
    this.providers.find((provider) => provider.id === id)?.label ?? 'Unknown source';

  readonly pageLabel = (page: string): string | undefined => pageOwner(page, this.providers)?.label;

  private async change(run: () => Promise<ProviderConfig | null | undefined>): Promise<boolean> {
    this.busy = true;
    try {
      const config = await run();
      if (config === undefined) return false;
      this.requests.next();
      this.accept(config);
      this.finish();
      return true;
    } finally {
      this.busy = false;
    }
  }

  private accept(config: ProviderConfig | null): void {
    const previous = this.config;
    const replaced = identity(previous) !== identity(config);
    this.loadError = '';
    this.config = config;
    if (this.known && (replaced || previous?.updatedAt !== config?.updatedAt)) this.onChanged();
    if (this.known && replaced) this.revision += 1;
  }

  private finish(): void {
    this.known = true;
    this.loading = false;
    this.markLoaded();
  }
}

export const [getProviderConfig, setProviderConfig] = createContext<ProviderConfigStore>();
