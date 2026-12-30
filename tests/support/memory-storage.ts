export class MemoryStorage implements Storage {
  readonly values = new Map<string, string>();
  writes = 0;
  failWith: Error | undefined;
  failTimes = Infinity;

  get length() {
    return this.values.size;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    if (this.failWith && this.failTimes > 0) {
      this.failTimes -= 1;
      throw this.failWith;
    }
    this.writes += 1;
    this.values.set(key, value);
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  clear() {
    this.values.clear();
  }
}
