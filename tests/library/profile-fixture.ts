import { LibraryProfiles } from '$lib/library/profiles.svelte';
import { LibraryStore } from '$lib/library/store.svelte';
import { MemoryStorage } from '../support/memory-storage.ts';

export const LIBRARY_KEY = 'streamsplease.library.v2';

export class ProfileDevice {
  readonly storage = new MemoryStorage();
  readonly social = {
    displayName: 'Sem',
    setDisplayName: (name: string) => { this.social.displayName = name; }
  };
  library!: LibraryStore;
  profiles!: LibraryProfiles;
  onSwitch = () => undefined as void;

  private readonly window = Object.assign(new EventTarget(), { localStorage: this.storage });

  use(): this {
    Object.defineProperty(globalThis, 'window', { value: this.window, configurable: true, writable: true });
    return this;
  }

  open(): this {
    this.use();
    this.library = new LibraryStore();
    this.profiles = new LibraryProfiles({ library: this.library, social: this.social, onSwitch: () => this.onSwitch() });
    return this;
  }

  add(name: string): string {
    this.use().profiles.setEnabled(true);
    return this.profiles.create(name).id;
  }

  edit(profile: string, change: (library: LibraryStore) => void): void {
    const { active } = this.use().profiles;
    this.profiles.select(profile);
    change(this.library);
    this.profiles.select(active.id);
  }
}
