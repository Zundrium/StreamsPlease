import type { RoomChannel } from '$lib/room/protocol';

export type RoomHostResult = { invite: string };

export type RoomJoinResult = { selfId: number; hostName: string; friendCode?: string };

export type RoomTarget = string | { onCode: (modules: string | null) => void; onNearby?: RoomChannel };
