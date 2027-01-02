import { MAIN_PROFILE, MAX_PROFILE_NAME, type LibraryProfile } from '$lib/library/profile-types';
import { MAX_NAME_LENGTH } from '$lib/room/protocol';

const plain = (name: string) => name.trim().replace(/\s+/g, ' ');

export function profileNameProblem(name: string, profiles: readonly LibraryProfile[], id?: string): string | undefined {
  const limit = id === MAIN_PROFILE ? MAX_NAME_LENGTH : MAX_PROFILE_NAME;
  const wanted = plain(name);
  if (!wanted) return 'Enter a name.';
  if ([...wanted].length > limit) return `Use at most ${limit} characters.`;
  const same = (profile: LibraryProfile) => plain(profile.name).toLocaleLowerCase() === wanted.toLocaleLowerCase();
  if (profiles.some(profile => profile.id !== id && same(profile))) return `There is already a profile named ${wanted}.`;
}
