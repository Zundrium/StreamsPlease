import type { MpvEvent, MpvEventFromProperties, MpvFormat, MpvObservableProperty } from 'tauri-plugin-libmpv-api';
import { isRecord } from '$lib/catalog/guards';
import type { MpvApi } from '$lib/player/mpv-client';
import { OBSERVED_PROPERTIES, type ObservedProperty } from '$lib/player/mpv-config';
import type { MobileAction } from '$lib/types';

type Send = (action: MobileAction) => Promise<unknown>;
type Property = MpvEventFromProperties<ObservedProperty>;

function property(value: Record<string, unknown>): Property | undefined {
  const { name, data } = value;
  const format = OBSERVED_PROPERTIES.find((entry) => entry[0] === name);
  if (!format) return;
  if (data === null && format[2] !== 'none') return;
  if (data !== null) {
    if (format[1] === 'flag' && typeof data !== 'boolean') return;
    if (format[1] === 'double' && (typeof data !== 'number' || !Number.isFinite(data))) return;
    if (format[1] === 'string' && typeof data !== 'string') return;
    if (format[1] === 'node' && !Array.isArray(data)) return;
  }
  return { event: 'property-change', name, data, id: 0 } as Property;
}

export function androidPlayer(send: Send) {
  let onProperty: ((value: Property) => void) | undefined;
  let onEvent: ((event: MpvEvent) => void) | undefined;
  const execute = async (action: MobileAction) => { await send(action); };
  const api: MpvApi = {
    async init(config) {
      await execute({ type: 'init', language: String(config?.initialOptions?.slang ?? 'en') });
      return 'main';
    },
    destroy: () => execute({ type: 'destroy' }),
    async observeProperties<const T extends readonly MpvObservableProperty[]>(
      properties: T, callback: (event: MpvEventFromProperties<T[number]>) => void
    ) {
      const listener = (event: Property) => {
        if (properties.some(([name]) => name === event.name)) {
          callback(event as MpvEventFromProperties<T[number]>);
        }
      };
      onProperty = listener;
      return () => { if (onProperty === listener) onProperty = undefined; };
    },
    async listenEvents(callback) {
      onEvent = callback;
      return () => { if (onEvent === callback) onEvent = undefined; };
    },
    async command(command, args) {
      if (command === 'stop') return execute({ type: 'stop' });
      if (command === 'seek' && typeof args?.[0] === 'number' && args[1] === 'absolute+exact') {
        return execute({ type: 'seek', seconds: args[0] });
      }
      if (command === 'loadfile' && typeof args?.[0] === 'string' && args[1] === 'replace') {
        const options = args[3];
        if (options !== undefined && options !== 'pause=yes' && !/^start=\d+$/.test(String(options))) {
          throw new Error('Unsupported mobile playback options.');
        }
        const start = typeof options === 'string' && options.startsWith('start=') ? Number(options.slice(6)) : 0;
        return execute({ type: 'load', url: args[0], start });
      }
      throw new Error('Unsupported mobile playback command.');
    },
    async setProperty(name, value) {
      if ((name === 'pause' || name === 'mute') && typeof value === 'boolean') {
        return execute({ type: name, value });
      }
      if ((name === 'speed' || name === 'volume') && typeof value === 'number') {
        return execute({ type: name, value });
      }
      if ((name === 'aid' || name === 'sid' || name === 'slang') && typeof value === 'string') {
        return execute({ type: name === 'aid' ? 'audio' : name === 'sid' ? 'subtitles' : 'language', value });
      }
      throw new Error('Unsupported mobile player property.');
    },
    async getProperty<R>(name: string, format: MpvFormat): Promise<R> {
      if (name === 'path' && format === 'string') {
        const path = await send({ type: 'path' });
        return (typeof path === 'string' ? path : null) as R;
      }
      if (name === 'time-pos' && format === 'double') {
        const seconds = await send({ type: 'position' });
        return (typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : null) as R;
      }
      if (name === 'paused-for-cache' && format === 'flag') {
        const paused = await send({ type: 'buffering' });
        return (paused !== false) as R;
      }
      throw new Error('Unsupported mobile player query.');
    },
    setVideoMarginRatio: ({ top = 0, bottom = 0, left = 0, right = 0 }) =>
      execute({ type: 'viewport', top, bottom, left, right })
  };

  function receive(value: unknown): void {
    if (!isRecord(value)) return;
    const event = value.event;
    if (event === 'property-change') {
      const changed = property(value);
      if (changed) onProperty?.(changed);
    } else if (event === 'file-loaded' || event === 'video-reconfig' || event === 'playback-restart') {
      onEvent?.({ event });
    } else if (event === 'start-file') {
      onEvent?.({ event, playlist_entry_id: 0 });
    } else if (event === 'end-file') {
      onEvent?.({
        event, reason: value.reason === 'error' ? 'error' : 'unknown', error: 0, playlist_entry_id: 0,
        playlist_insert_id: 0, playlist_insert_num_entries: 0
      });
    }
  }

  return { api, receive };
}
