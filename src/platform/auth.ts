import { persistentStorage, type KeyValueStorage } from './storage';

export type AuthMode = 'cookie' | 'bearer';

export interface AuthTokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
  hydrate?(): Promise<void>;
}

export interface AsyncSecureTokenBackend {
  load(): Promise<string | null>;
  save(token: string): Promise<void>;
  remove(): Promise<void>;
}

export function createHydratedAuthTokenStore(backend: AsyncSecureTokenBackend): AuthTokenStore & { hydrate(): Promise<void> } {
  // undefined means no local decision yet. A clear during load must win even when already signed out.
  let token: string | null | undefined;
  let loading: Promise<void> | undefined;
  let writes = Promise.resolve();

  function update(value: string | null) {
    token = value;
    // Serialize persistence so a slow save cannot restore a token after logout.
    writes = writes.then(() => value === null ? backend.remove() : backend.save(value)).catch(() => {});
  }

  async function load() {
    try {
      const saved = await backend.load();
      if (token === undefined) token = saved;
    } catch {
      // Secure storage can be unavailable while the device is locked. Allow a later retry.
    }
  }

  return {
    get: () => token ?? null,
    set: update,
    clear: () => update(null),
    hydrate() {
      if (token !== undefined) return Promise.resolve();
      return loading ??= load().finally(() => { loading = undefined; });
    },
  };
}

export const AUTH_TOKEN_STORAGE_KEY = 'hokse.auth-token';

export function resolveAuthMode(envMode?: string): AuthMode {
  return (envMode ?? '').trim().toLowerCase() === 'bearer' ? 'bearer' : 'cookie';
}

export function createStorageAuthTokenStore(storage: KeyValueStorage, key = AUTH_TOKEN_STORAGE_KEY): AuthTokenStore {
  return {
    get: () => storage.get(key),
    set: token => storage.set(key, token),
    clear: () => storage.remove(key),
  };
}

export function createNoopAuthTokenStore(): AuthTokenStore {
  return { get: () => null, set() {}, clear() {} };
}

function defaultTokenStore(mode: AuthMode): AuthTokenStore {
  return mode === 'bearer' ? createStorageAuthTokenStore(persistentStorage) : createNoopAuthTokenStore();
}

let currentAuthMode: AuthMode = resolveAuthMode(import.meta.env.VITE_AUTH_MODE);
let currentTokenStore: AuthTokenStore = defaultTokenStore(currentAuthMode);

export function getAuthMode(): AuthMode {
  return currentAuthMode;
}

export function isBearerAuthMode(): boolean {
  return currentAuthMode === 'bearer';
}

export const authTokenStore: AuthTokenStore = {
  get: () => currentTokenStore.get(),
  set: token => currentTokenStore.set(token),
  clear: () => currentTokenStore.clear(),
};

export function configureAuthAdapter(config: { mode: AuthMode; tokenStore?: AuthTokenStore }): void {
  currentAuthMode = config.mode;
  currentTokenStore = config.tokenStore ?? defaultTokenStore(config.mode);
}

export async function hydrateAuthAdapter(): Promise<void> {
  await currentTokenStore.hydrate?.();
}
