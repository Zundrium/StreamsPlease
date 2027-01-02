import type { RoomMedia } from '$lib/room/protocol';

export type LinkedDevice = { id: string; name: string };
export type DevicePlayback = {
  media: RoomMedia; playing: boolean; position: number; duration: number; speed: number; room: boolean; roomName?: string;
};
export type DeviceProfile = { id: string; name: string };
export type DeviceReport = { playback: DevicePlayback | null; profile?: DeviceProfile };
export type ProfileLink = { id: string; name: string; devices?: LinkedDevice[] };
export type DevicePairing = { code: string; modules: string; expiresIn: number };
export type ProfileRead = { contents: string; revision: string };
