export const MAIN_PROFILE = 'main';
export const MAX_PROFILES = 12;
export const MAX_PROFILE_NAME = 40;

export type LibraryProfile = { id: string; name: string; color: string };

export interface ProfileChoices {
  readonly enabled: boolean;
  readonly profiles: readonly LibraryProfile[];
  readonly active: LibraryProfile;
  setEnabled(enabled: boolean): void;
  create(name: string): LibraryProfile;
  rename(id: string, name: string): void;
  remove(id: string): void;
  select(id: string): void;
}
