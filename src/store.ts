// What minimail keeps besides your mail: sign-in sessions, passkeys, push subscriptions, rules, scheduled jobs and the
// accounts added in the app, with their passwords or Google's tokens.
// On Cloudflare it lives in the Durable Object's storage; locally in a JSON file next to minimail.ts.
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  list<T>(prefix: string): Promise<Map<string, T>>;
}

// Things the host (Bun or the Worker) does for the app.
export interface Host {
  store: Store;
  wakeAt(time: number): Promise<void>; // run app.wake() at this time (or earlier); a later call may move it
}

export function memoryStore(data: Record<string, unknown> = {}, save?: (data: Record<string, unknown>) => void): Store {
  const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  return {
    async get(key) { return copy(data[key]) as any; },
    async put(key, value) { data[key] = copy(value); save?.(data); },
    async delete(key) { const had = key in data; delete data[key]; save?.(data); return had; },
    async list(prefix) {
      return new Map(Object.keys(data).filter(k => k.startsWith(prefix)).sort().map(k => [k, copy(data[k]) as any]));
    },
  };
}
