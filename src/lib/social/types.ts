export type Friend = { name: string; code: string };
export type FriendProfile = { id: string; friends: Friend[] };
export type Watching = { title: string; episode: string };
export type Series = { slug: string; anilistId?: number; title: string; imageUrl: string };
export type FriendStatus = { person: Friend; watching: Watching | null; rejoin: string | null };
export type SocialAction =
  | { type: 'add' }
  | { type: 'status' }
  | { type: 'invite'; watching: Watching | null }
  | { type: 'sync'; series: Series };
export type SocialAnswer = { friend: Friend | null; invite: string | null };
export type SocialRequest =
  | { type: 'friendRequest'; id: string; from: Friend }
  | { type: 'invitation'; id: string; from: Friend; watching: Watching | null }
  | { type: 'sync'; id: string; from: Friend; series: Series };
export type SocialEvent = SocialRequest | { type: 'expired'; id: string };
