import { createContext } from 'svelte';
import { isRecord } from '$lib/catalog/guards';
import { writeLocalData, type LocalDataStorage } from '$lib/library';
import { isDeviceId } from '$lib/social/codes';
import {
  mergeRatings, parseRatingsProfile, RatingIndex, setRating,
  type RatingSeries, type RatingsProfile
} from '$lib/ratings/model';
import type { MalRating, RatingMapping } from '$lib/types';

type RatingDialog = { series: RatingSeries; completed: boolean; recommendations?: boolean };

export class RatingsStore {
  private storage: LocalDataStorage | undefined;
  private pending: RatingDialog | undefined;
  private profile = $state.raw<RatingsProfile>({ prompt: true, ratings: [] });
  private key = $state('');
  readonly ratings = $derived(this.profile.ratings);
  readonly prompt = $derived(this.profile.prompt);
  readonly index = $derived(new RatingIndex(this.ratings));
  readonly ready = $derived(Boolean(this.key));
  dialog = $state.raw<RatingDialog | null>(null);
  loadError = $state('');
  stored = false;

  constructor(storage?: LocalDataStorage) {
    this.storage = storage;
  }

  connect(profileId: string): void {
    const pending = this.pending;
    this.pending = undefined;
    this.dialog = null;
    this.stored = false;
    this.key = '';
    this.profile = { prompt: true, ratings: [] };
    this.loadError = '';
    if (!isDeviceId(profileId)) return;
    const key = 'streamsplease.ratings.v1.' + profileId;
    try {
      this.storage ??= window.localStorage;
      const source = this.storage.getItem(key);
      if (source !== null) {
        const raw: unknown = JSON.parse(source);
        const profile = parseRatingsProfile(raw);
        if (!isRecord(raw) || !Array.isArray(raw.ratings) || raw.ratings.length !== profile.ratings.length) {
          throw new Error('Invalid saved ratings.');
        }
        this.profile = profile;
        this.stored = true;
      }
      this.key = key;
      if (pending) this.offer(pending.series, { recommendations: pending.recommendations });
    } catch {
      this.loadError = 'Your ratings could not be read. The saved data has been left in place.';
    }
  }

  private save(profile: RatingsProfile): void {
    if (!this.storage || !this.key) throw new Error('Your ratings profile is unavailable.');
    try {
      writeLocalData(this.storage, this.key, JSON.stringify(profile));
    } catch {
      throw new Error('Your ratings could not be saved. Check the available storage and try again.');
    }
    this.profile = profile;
    this.stored = true;
  }

  setPrompt(enabled: boolean): void {
    this.save({ ...this.profile, prompt: enabled });
  }

  applyProfile(profile: RatingsProfile): void {
    const active = this.dialog?.completed ? this.dialog : null;
    const answered = active && this.index.find(active.series);
    this.save(profile);
    if (!active) return;
    const score = this.index.find(active.series);
    if (answered ? !score : !profile.prompt || score) this.dialog = null;
  }

  open(series: RatingSeries, completed = false): void {
    if (this.ready) this.dialog = { series, completed };
  }

  offer(series: RatingSeries | undefined, { recommendations = true } = {}): void {
    const prompt = series && { series, completed: true, recommendations };
    if (!this.ready) {
      if (!this.loadError) this.pending = prompt;
      return;
    }
    if (prompt && this.prompt && !this.dialog && !this.index.find(prompt.series)) this.dialog = prompt;
  }

  rate(series: RatingSeries, score: number | undefined): void {
    this.save({ ...this.profile, ratings: setRating(this.ratings, series, score) });
  }

  importScores(rows: MalRating[], mappings: RatingMapping[], replace: boolean) {
    const { ratings, ...counts } = mergeRatings(this.ratings, rows, mappings, replace);
    this.save({ ...this.profile, ratings });
    return counts;
  }
}

export const [getRatings, setRatings] = createContext<RatingsStore>();
