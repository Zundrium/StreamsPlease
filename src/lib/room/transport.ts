import { Channel } from '@tauri-apps/api/core';
import { callBackend, isTauri, type BackendCall } from '$lib/backend/invoke';
import {
  parseRoomEvent,
  type RoomChannel,
  type RoomEvent,
  type RoomOutbound,
  type RoomTransport
} from '$lib/room/protocol';
import type { RoomHostResult, RoomJoinResult, RoomTarget } from '$lib/room/results';
import { isRecord } from '$lib/shared/guards';

export type BackendRoomTransportOptions = {
  call: BackendCall;
  createChannel: () => RoomChannel;
  onEvent: (event: RoomEvent) => void;
  onError?: (reason: unknown) => void;
};

export class BackendRoomTransport implements RoomTransport {
  private readonly options: BackendRoomTransportOptions;
  private channel: RoomChannel | null = null;

  constructor(options: BackendRoomTransportOptions) {
    this.options = options;
  }

  host(name: string, nearby = false): Promise<RoomHostResult> {
    return this.options.call('room_host', { name, onEvent: this.openChannel(), ...(nearby && { nearby }) });
  }

  join(invite: RoomTarget, name: string): Promise<RoomJoinResult> {
    const onEvent = this.openChannel();
    if (typeof invite === 'string') return this.options.call('room_join', { invite, name, onEvent });
    const onCode = this.options.createChannel();
    onCode.onmessage = value => {
      if (this.channel !== onEvent) return;
      if (value === null) return invite.onCode(null);
      if (!isRecord(value) || typeof value.modules !== 'string') return;
      const size = Math.sqrt(value.modules.length);
      if (size >= 21 && size <= 177 && size % 4 === 1 && /^[01]+$/.test(value.modules)) invite.onCode(value.modules);
    };
    const onNearby = invite.onNearby ?? this.options.createChannel();
    return this.options.call('room_tv_receive', { onCode, onEvent, onNearby });
  }

  send(message: RoomOutbound): void {
    if (!this.channel) return;
    this.options.call('room_send', { message }).catch((reason) => this.options.onError?.(reason));
  }

  remove(id: number): Promise<void> {
    return this.options.call('room_remove', { id });
  }

  lock(locked: boolean): Promise<void> {
    return this.options.call('room_lock', { locked });
  }

  leave(): Promise<void> {
    this.channel = null;
    return this.options.call('room_leave');
  }

  private openChannel(): RoomChannel {
    const channel = this.options.createChannel();
    channel.onmessage = (value) => {
      if (this.channel !== channel) return;
      const event = parseRoomEvent(value);
      if (event) this.options.onEvent(event);
    };
    this.channel = channel;
    return channel;
  }
}

export function createRoomChannel(): RoomChannel {
  return isTauri() ? new Channel<unknown>() : { onmessage: () => undefined };
}

export function createRoomTransport(
  onEvent: (event: RoomEvent) => void,
  onError?: (reason: unknown) => void
): BackendRoomTransport {
  return new BackendRoomTransport({
    call: callBackend,
    createChannel: createRoomChannel,
    onEvent,
    onError
  });
}
