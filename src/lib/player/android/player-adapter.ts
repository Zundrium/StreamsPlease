import type { MpvFormat } from 'tauri-plugin-libmpv-api';
import type { MpvApi } from '$lib/player/mpv/client';
import type { MobileAction } from '$lib/player/android/actions';
import { MobileEvents } from '$lib/player/android/events';

type Send = (action: MobileAction) => Promise<unknown>;

function startPosition(options: unknown) {
  if (options === undefined || options === 'pause=yes') return 0;
  if (typeof options === 'string' && /^start=\d+$/.test(options)) return Number(options.slice(6));
  throw new Error('Unsupported mobile playback options.');
}

function mobileCommand(command: string, args?: readonly unknown[]): MobileAction {
  if (command === 'stop') return { type: 'stop' };
  if (command === 'seek' && typeof args?.[0] === 'number' && args[1] === 'absolute+exact') {
    return { type: 'seek', seconds: args[0] };
  }
  if (command === 'loadfile' && typeof args?.[0] === 'string' && args[1] === 'replace') {
    return { type: 'load', url: args[0], start: startPosition(args[3]) };
  }
  throw new Error('Unsupported mobile playback command.');
}

function mobileProperty(name: string, value: unknown): MobileAction {
  if ((name === 'pause' || name === 'mute') && typeof value === 'boolean') return { type: name, value };
  if ((name === 'speed' || name === 'volume') && typeof value === 'number') return { type: name, value };
  if ((name === 'aid' || name === 'sid' || name === 'slang') && typeof value === 'string') {
    const type = { aid: 'audio', sid: 'subtitles', slang: 'language' } as const;
    return { type: type[name], value };
  }
  throw new Error('Unsupported mobile player property.');
}

async function query(send: Send, name: string, format: MpvFormat) {
  if (name === 'path' && format === 'string') {
    const path = await send({ type: 'path' });
    return typeof path === 'string' ? path : null;
  }
  if (name === 'time-pos' && format === 'double') {
    const seconds = await send({ type: 'position' });
    return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : null;
  }
  if (name === 'paused-for-cache' && format === 'flag') return await send({ type: 'buffering' }) !== false;
  throw new Error('Unsupported mobile player query.');
}

function mobileApi(send: Send, events: MobileEvents, hdr: () => boolean): MpvApi {
  return {
    async init(config) {
      await send({ type: 'init', language: String(config?.initialOptions?.slang ?? 'en'), ...(hdr() ? { hdr: true } : {}) });
      return 'main';
    },
    destroy: async () => { await send({ type: 'destroy' }); },
    observeProperties: events.observeProperties,
    listenEvents: events.listenEvents,
    command: async (name, args) => { await send(mobileCommand(name, args)); },
    setProperty: async (name, value) => { await send(mobileProperty(name, value)); },
    getProperty: <R>(name: string, format: MpvFormat) => query(send, name, format) as Promise<R>,
    setVideoMarginRatio: async margins => { await send({ type: 'viewport', ...defaultMargins, ...margins }); }
  };
}

const defaultMargins = { top: 0, bottom: 0, left: 0, right: 0 };

export function androidPlayer(send: Send, hdr = () => false) {
  const events = new MobileEvents();
  return { api: mobileApi(send, events, hdr), receive: events.receive };
}
