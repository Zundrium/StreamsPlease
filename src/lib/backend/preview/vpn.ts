import { scenario } from '$lib/backend/preview/nearby';
import type { PreviewHandlers } from '$lib/backend/preview/types';
import { emptyDraft, type VpnDraft, type VpnOffer, type VpnStatus } from '$lib/vpn/types';

const OFFER: VpnOffer = { name: 'amsterdam.conf', server: 'nl-ams.example.com' };
const NONE: VpnStatus = { name: null, server: null, enabled: false, connection: 'off', error: null };
const DAMAGED = 'The saved VPN configuration cannot be read. Torrents stay blocked until you add it again or remove it.';

function initialStatus(): VpnStatus {
  const mode = typeof window === 'undefined' ? null : scenario('vpn');
  if (mode === 'on') return { ...OFFER, enabled: true, connection: 'connected', error: null };
  if (mode === 'connecting') return { ...OFFER, enabled: true, connection: 'connecting', error: null };
  if (mode === 'damaged') return { ...NONE, connection: 'blocked', error: DAMAGED };
  return NONE;
}

let status = initialStatus();

function update(next: Partial<VpnStatus>): VpnStatus {
  status = { ...status, error: null, ...next };
  status.connection = status.enabled ? 'connected' : 'off';
  return status;
}

function save({ name, endpoint, privateKey }: VpnDraft): VpnStatus {
  if (privateKey.length !== 44) throw new Error('The WireGuard configuration has a missing or invalid PrivateKey.');
  return update({ name: name || 'WireGuard', server: endpoint.split(':')[0], enabled: true });
}

function chosenFile(): VpnDraft {
  return {
    ...emptyDraft(), name: OFFER.name, endpoint: OFFER.server + ':51820', address: '10.14.0.2/16',
    dns: '10.14.0.1', publicKey: 'B'.repeat(43) + '='
  };
}

function offerFrom(device: string): VpnOffer | null {
  if (device === 'preview-offline') throw new Error('Not reachable. Open StreamsPlease on that device.');
  return scenario('vpn') === 'offer' && device !== 'preview-idle' ? OFFER : null;
}

function copyFrom(device: string): VpnStatus {
  const offer = offerFrom(device);
  if (!offer) throw new Error('That device has no VPN configuration.');
  return update({ ...offer, enabled: true });
}

export const vpnHandlers = {
  vpn_status: () => status,
  vpn_set: ({ draft }) => save(draft),
  vpn_choose: () => scenario('file') === 'cancel' ? null : chosenFile(),
  vpn_enable: ({ enabled }) => update({ enabled }),
  vpn_remove: () => update(NONE),
  device_vpn_offer: ({ device }) => offerFrom(device),
  device_vpn_copy: ({ device }) => copyFrom(device)
} satisfies Partial<PreviewHandlers>;
