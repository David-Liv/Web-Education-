import { persistentStorage, type KeyValueStorage } from './storage';

export type AuthMode = 'cookie' | 'bearer';

export interface AuthTokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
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
