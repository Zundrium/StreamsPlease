import { cleanDisplayName } from '$lib/room/protocol';
import { isRecord } from '$lib/shared/guards';

export type NearbyTarget = { session: string; peer: string };
export type NearbyDevice = { id: string; name: string; platform: 'tv' | 'phone' | 'pc' };
export type Comparison = { request: string; digits: string; name: string };

export function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 48 && cleanDisplayName(name) === name;
}

export function validDevice(device: unknown): device is NearbyDevice {
  return isRecord(device) && validName(device.name) && typeof device.id === 'string'
    && /^(pc|phone)-[a-z0-9]{52}$/.test(device.id)
    && ['tv', 'phone', 'pc'].includes(String(device.platform));
}

export function comparison(value: Record<string, unknown>): Comparison | null {
  const { request, digits, name } = value;
  if (!validName(name) || typeof request !== 'string' || !/^[a-z0-9]{52}$/.test(request)) return null;
  if (typeof digits !== 'string' || !/^\d{6}$/.test(digits)) return null;
  return { request, digits, name };
}

export function formattedCode(digits: string) {
  return digits.slice(0, 3) + ' ' + digits.slice(3);
}
