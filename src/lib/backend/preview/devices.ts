import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import { SINTEL_MAGNET } from '$lib/backend/preview/torrent';
import { previewBrowse, previewCompare, previewSelect, previewStop, scenario } from '$lib/backend/preview/nearby';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import { captureProfile, profilePreferences, profileToken, serializeProfile } from '$lib/sync/profile';
import type { RoomChannel } from '$lib/room/protocol';
import type { DevicePairing, DevicePlayback, DeviceReport, ProfileLink } from '$lib/sync/types';
import type { PreviewHandlers } from '$lib/backend/preview/types';

let demoLink: ProfileLink | null = null;
let demoProfile = '';
let demoRevision = 0;
let demoEvents: RoomChannel | undefined;
let demoPairing: ReturnType<typeof setTimeout> | undefined;
let seeded = false;
const demoPlayback: DevicePlayback = {
  media: { magnet: SINTEL_MAGNET, title: 'Sintel', episode: '03', slug: 'sintel', imageUrl: '', quality: '1080' },
  playing: true, position: 754, duration: 1_420, speed: 1, room: false
};
let demoAway = false;
let demoInRoom = false;
const demoStarted = Date.now();
let demoPausedAt = 0;
const DEMO_CODE = 'spdevice1:preview#preview';

function linkDemo(device: string): ProfileLink {
  const known = demoLink?.devices?.filter(({ name }) => name !== device) ?? [];
  const devices = [...known, { id: device.toLowerCase() + '-' + Date.now(), name: device }];
  demoLink = { id: JSON.parse(demoProfile).id, name: '', devices };
  return demoLink;
}

function demoModules(): string {
  const size = 41;
  const fromFinder = (value: number) => Math.abs(Math.min(value, size - 1 - value) - 3);
  return Array.from({ length: size * size }, (_, index) => {
    const x = index % size;
    const y = Math.floor(index / size);
    const ring = Math.max(fromFinder(x), fromFinder(y));
    if (ring <= 4 && Math.min(x, y) < size / 2) return ring === 2 || ring === 4 ? '0' : '1';
    return (x * 7 + y * 13 + x * y) % 5 < 2 ? '1' : '0';
  }).join('');
}

function demoOffer(): DevicePairing {
  return { code: DEMO_CODE, modules: demoModules(), expiresIn: 300 };
}

function stopPairing(): void {
  clearTimeout(demoPairing);
  previewStop('offer');
}

function advertise(onNearby: RoomChannel): void {
  stopPairing();
  if (scenario('nearby') === 'blocked') return onNearby.onmessage({ type: 'unavailable' });
  onNearby.onmessage({ type: 'visible', name: 'Windows PC · DEMO' });
  if (scenario('nearby') !== 'request') return;
  demoPairing = setTimeout(async () => {
    if (!await previewCompare('offer', onNearby, 'Android phone')) return;
    linkDemo('Phone');
    demoEvents?.onmessage({ type: 'linked' });
  }, 3_000);
}

function joinDemo(code: string, name = 'Desktop'): ProfileLink {
  if (!code.startsWith('spdevice1:')) {
    throw new Error('This is not a StreamsPlease device code. Show the QR code on your other device.');
  }
  demoProfile ||= serializeProfile(captureProfile(undefined, {
    library: [], ratings: [], preferences: profilePreferences(DEFAULT_SETTINGS, true)
  }, profileToken(), profileToken(), 0));
  demoInRoom = true;
  return linkDemo(name);
}

function previewStatus(): ProfileLink | null {
  if (!seeded && scenario('devices') === 'demo') {
    seeded = true;
    const link = joinDemo(DEMO_CODE);
    link.devices = [
      { id: 'preview-pc', name: 'Living room PC' },
      { id: 'preview-idle', name: 'Kitchen tablet' },
      { id: 'preview-offline', name: 'Travel phone' }
    ];
  }
  return demoLink;
}

function previewReport(device: string): DeviceReport {
  if (device === 'preview-offline') throw new Error('Device unavailable.');
  if (device === 'preview-idle') return { playback: null, profile: { id: 'a'.repeat(32), name: 'Anna' } };
  const position = demoPlayback.position + ((demoPausedAt || Date.now()) - demoStarted) / 1_000;
  return { playback: {
    ...demoPlayback, playing: !demoPausedAt, room: demoInRoom, position: Math.min(demoPlayback.duration, position)
  } };
}

function previewGroup(device: string): null {
  if (device === 'preview-offline' && (demoAway || scenario('sync') !== 'left')) {
    throw new Error('Open StreamsPlease on Travel phone to sync again.');
  }
  return null;
}

export const deviceHandlers = {
  profile_status: previewStatus,
  profile_select: ({ initial }) => {
    stopPairing();
    if (initial) {
      demoProfile = initial;
      demoRevision++;
    }
    if (!demoProfile) throw new Error('Create a preview profile first.');
    demoLink = { id: JSON.parse(demoProfile).id, name: 'StreamsPlease.profile.json (preview)' };
    return demoLink;
  },
  profile_read: ({ id, device }) => {
    if (device === 'preview-idle' && scenario('sync') === 'failed') throw new Error('The profile on Kitchen tablet cannot be read.');
    if (device === 'preview-offline') demoAway = true;
    if (demoLink?.id !== id) throw new Error('The preview profile is disconnected.');
    return { contents: demoProfile, revision: String(demoRevision) };
  },
  profile_write: ({ id, expected, contents }) => {
    if (demoLink?.id !== id || expected !== String(demoRevision)) return false;
    demoProfile = contents;
    demoRevision++;
    return true;
  },
  profile_disconnect: () => {
    stopPairing();
    demoLink = null;
  },
  nearby_browse: args => previewBrowse(args, demoLink?.devices?.map(({ name }) => name) ?? []),
  device_listen: ({ onEvent }) => { demoEvents = onEvent; },
  device_pair: ({ initial, onNearby }) => {
    if (!demoLink) demoProfile = initial;
    advertise(onNearby);
    return demoOffer();
  },
  device_pair_renew: ({ initial }) => {
    if (!demoLink) demoProfile = initial;
    return demoOffer();
  },
  device_pair_stop: stopPairing,
  device_link: ({ code }) => joinDemo(code),
  device_nearby: async target => {
    const device = await previewSelect(target);
    return joinDemo(DEMO_CODE, device.name.split(' · ')[0]);
  },
  device_scan: () => DEMO_CODE,
  device_remove: ({ device }) => {
    const devices = demoLink?.devices?.filter((known) => known.id !== device) ?? [];
    demoLink = demoLink && devices.length ? { ...demoLink, devices } : null;
    if (!demoLink) clearTimeout(demoPairing);
    return demoLink;
  },
  device_group: ({ device }) => previewGroup(device),
  device_playing: ({ device }) => previewReport(device),
  device_pause: () => { demoPausedAt ||= Date.now(); },
  device_join: ({ device }) => {
    setTimeout(() => demoEvents?.onmessage({ type: 'joinAnswered', device, invite: previewInvite(PREVIEW_PEOPLE.host) }), 2_000);
  },
  device_answer: () => undefined
} satisfies Partial<PreviewHandlers>;
