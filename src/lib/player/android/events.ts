import type { MpvEvent, MpvEventFromProperties, MpvObservableProperty } from 'tauri-plugin-libmpv-api';
import { isRecord } from '$lib/shared/guards';
import { OBSERVED_PROPERTIES, type ObservedProperty } from '$lib/player/mpv/options';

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

function playbackEvent(value: Record<string, unknown>): MpvEvent | undefined {
  const { event } = value;
  if (event === 'file-loaded' || event === 'video-reconfig' || event === 'playback-restart') return { event };
  if (event === 'start-file') return { event, playlist_entry_id: 0 };
  if (event !== 'end-file') return;
  return {
    event, reason: value.reason === 'error' ? 'error' : 'unknown', error: 0, playlist_entry_id: 0,
    playlist_insert_id: 0, playlist_insert_num_entries: 0
  };
}

export class MobileEvents {
  private onProperty?: (value: Property) => void;
  private onEvent?: (event: MpvEvent) => void;

  observeProperties = async <const T extends readonly MpvObservableProperty[]>(
    properties: T, callback: (event: MpvEventFromProperties<T[number]>) => void
  ) => {
    const listener = (event: Property) => {
      if (properties.some(([name]) => name === event.name)) {
        callback(event as MpvEventFromProperties<T[number]>);
      }
    };
    this.onProperty = listener;
    return () => { if (this.onProperty === listener) this.onProperty = undefined; };
  };

  listenEvents = async (callback: (event: MpvEvent) => void) => {
    this.onEvent = callback;
    return () => { if (this.onEvent === callback) this.onEvent = undefined; };
  };

  receive = (value: unknown) => {
    if (!isRecord(value)) return;
    if (value.event === 'property-change') {
      const changed = property(value);
      if (changed) this.onProperty?.(changed);
      return;
    }
    const event = playbackEvent(value);
    if (event) this.onEvent?.(event);
  };
}
