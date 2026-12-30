import manifest from '../../../../package.json' with { type: 'json' };
import { catalogHandlers } from '$lib/backend/preview/catalog';
import { previewId } from '$lib/backend/preview/catalog-fixtures';
import { deviceHandlers } from '$lib/backend/preview/devices';
import { previewBrowse, previewConfirm, previewSelect, previewStop, scenario } from '$lib/backend/preview/nearby';
import { releaseHandlers } from '$lib/backend/preview/releases';
import { PREVIEW_DURATION } from '$lib/backend/preview/playback';
import { providerHandlers } from '$lib/backend/preview/providers';
import { ratingHandlers } from '$lib/backend/preview/ratings';
import { PreviewRoom } from '$lib/backend/preview/room';
import { seedingHandlers } from '$lib/backend/preview/seeding';
import { showHandlers } from '$lib/backend/preview/shows';
import { PREVIEW_PEOPLE, PreviewSocial, previewInvite } from '$lib/backend/preview/social';
import { SINTEL_MAGNET, torrentHandlers } from '$lib/backend/preview/torrent';
import type { PreviewHandlers } from '$lib/backend/preview/types';
import type {
  BackendArgs,
  BackendArgsTuple,
  BackendCommand,
  BackendResult
} from '$lib/backend/command-contract';

export { SINTEL_MAGNET };

const previewSocial = new PreviewSocial();
const previewRoom = new PreviewRoom({
  magnet: SINTEL_MAGNET,
  title: 'Grand Blue S3',
  episode: '03',
  slug: 'grand-blue-s3',
  anilistId: previewId('grand-blue-s3'),
  imageUrl: 'https://example.com/covers/158194.jpg',
  quality: '1080'
});

const previewHandlers: PreviewHandlers = {
  ...catalogHandlers,
  ...deviceHandlers,
  ...releaseHandlers,
  ...providerHandlers,
  ...ratingHandlers,
  ...seedingHandlers,
  ...showHandlers,
  ...torrentHandlers,
  nearby_browse: previewBrowse,
  nearby_confirm: previewConfirm,
  nearby_stop: ({ session }) => previewStop(session),
  window_fullscreen: () => undefined,
  mobile_events: () => undefined,
  mobile_player: ({ action }) => action.type === 'buffering' ? false : action.type === 'position' ? 0 : null,
  is_television: () => scenario('tv') !== null,
  runtime_info: () => ({
    appVersion: `${manifest.version} (preview)`,
    engine: 'librqbit',
    engineVersion: '8.1.1-demo',
    streamPort: 42420,
    downloadDir: 'StreamsPlease / media',
    mpvAvailable: true,
    mpvVersion: 'mpv 0.40 (UI preview)',
    trailerAvailable: true,
    trailerRuntimeVersion: 'Browser embed (UI preview)'
  }),
  check_for_update: () => ({ status: 'upToDate' }),
  install_update: () => undefined,
  episode_segments: ({ duration }) => duration === PREVIEW_DURATION ? [
    { kind: 'opening', start: 22, end: 112 },
    { kind: 'ending', start: 780, end: 870 }
  ] : [],
  export_library_file: () => false,
  import_library_file: () => null,
  social_profile: ({ onEvent }) => previewSocial.init(onEvent),
  social_update: () => undefined,
  social_online: () => previewSocial.online(),
  social_contact: ({ code, action }) => previewSocial.contact(code, action, (person) => previewRoom.inviteFriend(person)),
  social_answer: ({ id, accepted }) => previewSocial.answer(id, accepted),
  social_remove: ({ code }) => previewSocial.remove(code),
  room_host: (args) => {
    previewSocial.online();
    return previewRoom.host(args, previewSocial.simulateGuests);
  },
  room_join: (args) => {
    const result = previewRoom.join(args);
    previewSocial.setActive(true);
    return result;
  },
  room_send: (args) => previewRoom.send(args),
  room_remove: (args) => previewRoom.remove(args),
  room_lock: (args) => previewRoom.lock(args),
  room_pass: () => previewInvite(PREVIEW_PEOPLE.host),
  room_tv_receive: args => previewRoom.receiveTv(args),
  room_tv_nearby: async args => {
    await previewSelect('tv', args);
    return previewRoom.sendNearby();
  },
  room_tv_send: ({ code }) => previewRoom.sendTv(code),
  room_leave: () => {
    previewSocial.setActive(false);
    previewRoom.leave();
  }
};

export async function callPreviewBackend<K extends BackendCommand>(
  name: K,
  ...[args]: BackendArgsTuple<K>
): Promise<BackendResult<K>> {
  await new Promise((resolve) => setTimeout(resolve, name === 'add_magnet' ? 650 : 80));
  if (!Object.hasOwn(previewHandlers, name)) {
    throw new Error(`The browser preview does not implement ${String(name)}.`);
  }
  const handler = previewHandlers[name] as (args: BackendArgs<K>) => BackendResult<K> | Promise<BackendResult<K>>;
  return handler((args ?? {}) as BackendArgs<K>);
}
