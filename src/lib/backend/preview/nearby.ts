import type { BackendArgs } from '$lib/backend/command-contract';
import type { NearbyDevice, NearbyTarget } from '$lib/nearby/types';
import type { RoomChannel } from '$lib/room/protocol';

const samples: NearbyDevice[] = [
  { name: 'Windows PC · HX6J', id: 'pc-' + 'hx6j'.repeat(13), platform: 'pc' },
  { name: 'Android phone · Y3TZ', id: 'phone-' + 'y3tz'.repeat(13), platform: 'phone' },
  { name: 'Android TV · J7PQ', id: 'phone-' + 'j7pq'.repeat(13), platform: 'tv' }
];

type Search = BackendArgs<'nearby_browse'> & { finish: () => void };
type Prompt = { request: string; session: string; finish: (accept: boolean) => void };
let search: Search | undefined;
let prompt: Prompt | undefined;
let sequence = 0;

export function scenario(name: string): string | null {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location?.search).get(name);
}

export function previewCompare(session: string, events: RoomChannel, name: string): Promise<boolean> {
  prompt?.finish(false);
  const request = String(++sequence).padStart(52, 'a');
  return new Promise(resolve => {
    const finish = (accept: boolean) => {
      prompt = undefined;
      events.onmessage({ type: 'dismiss', request, matched: accept });
      resolve(accept);
    };
    prompt = { request, session, finish };
    events.onmessage({ type: 'compare', request, name, digits: '482917' });
  });
}

export function previewStop(session: string): void {
  if (prompt?.session === session) prompt.finish(false);
  if (search?.session !== session) return;
  search.finish();
  search = undefined;
}

function list(target: Search, devices: NearbyDevice[]): void {
  if (search === target) target.onEvent.onmessage({ type: 'devices', devices });
}

export function previewBrowse(args: BackendArgs<'nearby_browse'>, linked: string[]): Promise<void> {
  if (search) previewStop(search.session);
  const strangers = scenario('nearby') === 'empty' ? [] : samples.filter(({ name }) => !linked.some(known => name.startsWith(known)));
  if (scenario('nearby') === 'blocked') throw new Error('Nearby discovery is unavailable. Check your network or use a QR code.');
  return new Promise(finish => {
    const current = search = { ...args, finish };
    list(current, strangers);
    if (scenario('nearby') !== 'changing') return;
    setTimeout(() => list(current, strangers.slice(1)), 4_000);
  });
}

export function previewConfirm({ request, accept }: BackendArgs<'nearby_confirm'>) {
  if (prompt?.request !== request) throw new Error('The pairing request expired.');
  prompt.finish(accept);
}

export async function previewSelect({ session, peer }: NearbyTarget): Promise<NearbyDevice> {
  const device = samples.find(entry => entry.id === peer);
  if (search?.session !== session || !device) throw new Error('This device is no longer available.');
  const accepted = await previewCompare(session, search.onEvent, device.name);
  if (!accepted || search?.session !== session) throw new Error('Pairing was cancelled.');
  return device;
}
