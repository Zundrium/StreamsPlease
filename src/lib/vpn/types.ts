export type VpnConnection = 'off' | 'connecting' | 'connected' | 'blocked';

export interface VpnStatus {
  name: string | null;
  server: string | null;
  enabled: boolean;
  connection: VpnConnection;
  error: string | null;
}

export interface VpnOffer {
  name: string;
  server: string;
}

export interface VpnDraft {
  name: string;
  privateKey: string;
  publicKey: string;
  endpoint: string;
  address: string;
  dns: string;
  presharedKey: string;
  mtu: string;
  keepalive: string;
}

export function emptyDraft(): VpnDraft {
  return {
    name: '', privateKey: '', publicKey: '', endpoint: '', address: '', dns: '',
    presharedKey: '', mtu: '', keepalive: ''
  };
}
