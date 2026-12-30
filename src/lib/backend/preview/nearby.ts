import type { BackendArgs } from '$lib/backend/command-contract';
import type { NearbyDevice, NearbyKind, NearbyTarget } from '$lib/nearby/types';
import type { RoomChannel } from '$lib/room/protocol';

const samples: Record<NearbyKind, NearbyDevice[]> = {
  tv: [
    { name: 'Android TV · J7PQ', id: 'tv-' + 'j7pq'.repeat(13) },
    { name: 'Android TV · BT5D', id: 'tv-' + 'bt5d'.repeat(13) }
  ],
  profile: [
    { name: 'Windows PC · HX6J', id: 'pc-' + 'hx6j'.repeat(13) },
    { name: 'Android phone · Y3TZ', id: 'phone-' + 'y3tz'.repeat(13) }
  ]
};

type Search = BackendArgs<'nearby_browse'> & { finish: () => void };
type Prompt = { request: string; session: string; finish: (accept: boolean) => void };
let search: Search | undefined;
let prompt: Prompt | undefined;
let sequence = 0;

export function scenario(name: string): string | null {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(name);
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

export function previewBrowse(args: BackendArgs<'nearby_browse'>): Promise<void> {
  if (search) previewStop(search.session);
  if (scenario('nearby') === 'blocked') throw new Error('Nearby discovery is unavailable. Check your network or use a QR code.');
  const devices = scenario('nearby') === 'empty' ? [] : samples[args.kind];
  return new Promise(finish => {
    search = { ...args, finish };
    args.onEvent.onmessage({ type: 'devices', devices });
  });
}

export function previewConfirm({ request, accept }: BackendArgs<'nearby_confirm'>) {
  if (prompt?.request !== request) throw new Error('The pairing request expired.');
  prompt.finish(accept);
}

export async function previewSelect(kind: NearbyKind, { session, peer }: NearbyTarget): Promise<void> {
  const device = samples[kind].find(entry => entry.id === peer);
  if (search?.session !== session || search.kind !== kind || !device) throw new Error('This device is no longer available.');
  const accepted = await previewCompare(session, search.onEvent, device.name);
  if (!accepted || search?.session !== session) throw new Error('Pairing was cancelled.');
}
