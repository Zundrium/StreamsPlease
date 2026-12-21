export const INVITE_PREFIX = 'sproom2:';
export const FRIEND_PREFIX = 'spfriend1:';
export const MAX_INVITE_LENGTH = 256;

const DEVICE_ID = /^[ybndrfg8ejkmcpqxot1uwisza345h769]{52}$/;
const RELAY = /^(?:euc1|use1|usw1|aps1)-1\.relay\.n0\.iroh\.link$/i;

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID.test(value);
}

export function friendId(code: unknown): string {
  if (typeof code !== 'string' || code.length > MAX_INVITE_LENGTH || !code.startsWith(FRIEND_PREFIX)) return '';
  const [id, relay, extra] = code.slice(FRIEND_PREFIX.length).split('@');
  return isDeviceId(id) && RELAY.test(relay) && extra === undefined ? id : '';
}

export function friendCodeFromInvite(invite: unknown): string {
  if (typeof invite !== 'string' || !invite.startsWith(INVITE_PREFIX) || invite.length > MAX_INVITE_LENGTH) return '';
  const [addr, ticket, extra] = invite.slice(INVITE_PREFIX.length).split('#');
  const code = FRIEND_PREFIX + addr;
  return friendId(code) && isDeviceId(ticket) && extra === undefined ? code : '';
}
