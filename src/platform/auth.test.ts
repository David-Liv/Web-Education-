import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, downloadApiBlob, parseContentDispositionFilename } from '../api/client';
import {
  AUTH_TOKEN_STORAGE_KEY, authTokenStore, configureAuthAdapter, createNoopAuthTokenStore,
  createHydratedAuthTokenStore, hydrateAuthAdapter, createStorageAuthTokenStore, getAuthMode, isBearerAuthMode, resolveAuthMode,
} from './auth';
import type { KeyValueStorage } from './storage';

const originalFetch = globalThis.fetch;
afterEach(() => {
  configureAuthAdapter({ mode: 'cookie' });
  globalThis.fetch = originalFetch;
});

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    get: key => map.get(key) ?? null,
    set: (key, value) => { map.set(key, value); },
    remove: key => { map.delete(key); },
    keys: (prefix = '') => [...map.keys()].filter(key => key.startsWith(prefix)),
  };
}

function useBearer() {
  const tokenStore = createStorageAuthTokenStore(memoryStorage());
  configureAuthAdapter({ mode: 'bearer', tokenStore });
  return tokenStore;
}

function mockRequests(...responses: Response[]) {
  const requests: RequestInit[] = [];
  globalThis.fetch = async (_url, init = {}) => {
    requests.push(init);
    const response = responses.shift();
    if (!response) throw new Error('Unexpected request');
    return response;
  };
  return requests;
}

describe('platform auth adapter', () => {
  it('defaults to cookies unless bearer is explicitly selected', () => {
    for (const mode of [undefined, 'cookie', 'unknown']) expect(resolveAuthMode(mode)).toBe('cookie');
    for (const mode of ['bearer', 'BEARER', ' Bearer ']) expect(resolveAuthMode(mode)).toBe('bearer');
  });

  it('never retains tokens in the no-op store', () => {
    const store = createNoopAuthTokenStore();
    store.set('test');
    expect(store.get()).toBeNull();
    store.clear();
    expect(store.get()).toBeNull();
  });

  it('persists and removes only the configured key', () => {
    const storage = memoryStorage();
    const store = createStorageAuthTokenStore(storage);
    const other = createStorageAuthTokenStore(storage, 'other');
    expect(store.get()).toBeNull();
    store.set('first');
    other.set('second');
    expect(storage.get(AUTH_TOKEN_STORAGE_KEY)).toBe('first');
    expect(store.get()).toBe('first');
    store.clear();
    expect(store.get()).toBeNull();
    expect(other.get()).toBe('second');
  });
});

describe('secure token hydration', () => {
  function secureBackend() {
    return {
      load: vi.fn(async (): Promise<string | null> => 'saved'),
      save: vi.fn(async (_token: string) => {}),
      remove: vi.fn(async () => {}),
    };
  }

  it('shares startup hydration and exposes the token synchronously before API use', async () => {
    await hydrateAuthAdapter();
    const backend = secureBackend();
    configureAuthAdapter({ mode: 'bearer', tokenStore: createHydratedAuthTokenStore(backend) });
    expect(authTokenStore.get()).toBeNull();
    await Promise.all([hydrateAuthAdapter(), hydrateAuthAdapter()]);
    expect(authTokenStore.get()).toBe('saved');
    const requests = mockRequests(Response.json({}));
    await api('/bootstrap');
    expect(new Headers(requests[0].headers).get('Authorization')).toBe('Bearer saved');
    expect(backend.load).toHaveBeenCalledTimes(1);
    expect(backend.save).not.toHaveBeenCalled();
  });

  it.each(['set', 'clear'])('does not overwrite a local %s before or during hydration', async action => {
    for (const before of [true, false]) {
      const backend = secureBackend();
      const store = createHydratedAuthTokenStore(backend);
      const pending = before ? undefined : store.hydrate();
      if (action === 'set') store.set('new');
      else store.clear();
      const expected = action === 'set' ? 'new' : null;
      expect(store.get()).toBe(expected);
      await pending;
      await store.hydrate();
      expect(store.get()).toBe(expected);
      expect(backend.load).toHaveBeenCalledTimes(before ? 0 : 1);
    }
  });

  it('keeps writes ordered across slow saves, failures, logout and a fresh login', async () => {
    const backend = secureBackend();
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    backend.save.mockReturnValueOnce(blocked).mockRejectedValueOnce(new Error('locked'));
    backend.remove.mockRejectedValueOnce(new Error('unavailable'));
    const store = createHydratedAuthTokenStore(backend);
    await store.hydrate();
    store.set('first');
    store.set('second');
    store.clear();
    expect(store.get()).toBeNull();
    store.set('third');
    await Promise.resolve();
    expect(backend.save).toHaveBeenCalledTimes(1);
    expect(backend.remove).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(backend.save).toHaveBeenCalledTimes(3));
    expect(backend.save.mock.calls).toEqual([['first'], ['second'], ['third']]);
    const [remove] = backend.remove.mock.invocationCallOrder;
    expect(remove).toBeGreaterThan(backend.save.mock.invocationCallOrder[1]);
    expect(remove).toBeLessThan(backend.save.mock.invocationCallOrder[2]);
    expect(store.get()).toBe('third');
  });

  it('starts signed out if secure storage fails and can retry', async () => {
    const backend = secureBackend();
    backend.load.mockRejectedValueOnce(new Error('locked'));
    configureAuthAdapter({ mode: 'bearer', tokenStore: createHydratedAuthTokenStore(backend) });
    await hydrateAuthAdapter();
    expect(authTokenStore.get()).toBeNull();
    await hydrateAuthAdapter();
    expect(authTokenStore.get()).toBe('saved');
  });
});

describe('Content-Disposition filenames', () => {
  it('prefers decoded UTF-8 names and handles plain filenames', () => {
    expect(parseContentDispositionFilename("attachment; filename=a.pdf; filename*=UTF-8''%E6%B8%AC%E8%A9%A6.pdf")).toBe('測試.pdf');
    expect(parseContentDispositionFilename(`attachment; filename*=utf-8''"a%20b.pdf"`)).toBe('a b.pdf');
    expect(parseContentDispositionFilename('attachment; filename="Guide 1.md"')).toBe('Guide 1.md');
    expect(parseContentDispositionFilename('inline; filename=guide.csv; size=42')).toBe('guide.csv');
  });

  it('rejects absent, invalid, empty and path-like names', () => {
    for (const header of [
      null, 'attachment', 'filename=" "', 'filename="broken', "filename*=UTF-8''%ZZ",
      'filename=../guide.md', 'filename="a\\b.txt"', "filename*=UTF-8''..%2Fguide.md",
    ]) expect(parseContentDispositionFilename(header)).toBeUndefined();
  });
});

describe('API authentication', () => {
  it('keeps cookie login, API and downloads same-origin without token headers', async () => {
    expect(getAuthMode()).toBe('cookie');
    expect(isBearerAuthMode()).toBe(false);
    const requests = mockRequests(Response.json({ id: 'web' }), Response.json({}), new Response('guide'));
    await api('/auth/login', 'POST', {});
    await api('/bootstrap');
    const { blob, filename } = await downloadApiBlob('/admin/guide?download=1');
    expect(await blob.text()).toBe('guide');
    expect(filename).toBeUndefined();
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.credentials).toBe('same-origin');
      const headers = new Headers(request.headers);
      expect(headers.get('Authorization')).toBeNull();
      expect(headers.get('X-Hokse-Auth-Mode')).toBeNull();
      expect(headers.get('X-Hokse-Client')).toBe('1');
    }
  });

  it.each(['/auth/login', '/auth/setup', '/auth/register'])('isolates the token issued by %s and uses it for JSON and downloads', async path => {
    const store = useBearer();
    const requests = mockRequests(
      Response.json({ id: 'native', sessionToken: 'test-token' }),
      Response.json({}),
      new Response('guide', { headers: { 'Content-Disposition': 'attachment; filename="guide.md"' } }),
    );
    expect(await api(path, 'POST', {})).toEqual({ id: 'native' });
    expect(store.get()).toBe('test-token');
    expect(new Headers(requests[0].headers).get('X-Hokse-Auth-Mode')).toBe('bearer');
    expect(new Headers(requests[0].headers).has('Authorization')).toBe(false);
    await api('/bootstrap');
    const { blob, filename } = await downloadApiBlob('/admin/guide?download=1');
    expect(filename).toBe('guide.md');
    expect(await blob.text()).toBe('guide');
    expect(requests.map(r => r.credentials)).toEqual(['omit', 'omit', 'omit']);
    for (const request of requests.slice(1)) {
      const headers = new Headers(request.headers);
      expect(headers.get('Authorization')).toBe('Bearer test-token');
      expect(headers.has('X-Hokse-Auth-Mode')).toBe(false);
      expect(headers.get('X-Hokse-Client')).toBe('1');
    }
  });

  it('clears only on non-auth 401 responses or a missing status identity', async () => {
    const store = useBearer();
    authTokenStore.set('saved');
    mockRequests(Response.json({}, { status: 401 }), Response.json({}, { status: 401 }),
      Response.json({ identity: { id: 'student' } }), Response.json({ identity: null }));
    await expect(api('/auth/login', 'POST', {})).rejects.toMatchObject({ status: 401 });
    expect(store.get()).toBe('saved');
    await expect(api('/bootstrap')).rejects.toMatchObject({ status: 401 });
    expect(store.get()).toBeNull();
    store.set('new');
    await api('/auth/status');
    expect(store.get()).toBe('new');
    await api('/auth/status');
    expect(store.get()).toBeNull();
  });

  it('clears local tokens on successful and expired logout', async () => {
    const store = useBearer();
    mockRequests(Response.json({ ok: true }), Response.json({}, { status: 401 }));
    store.set('valid');
    await api('/auth/logout', 'POST');
    expect(store.get()).toBeNull();
    store.set('expired');
    await expect(api('/auth/logout', 'POST')).rejects.toMatchObject({ status: 401 });
    expect(store.get()).toBeNull();
  });

  it('clears expired download tokens and reports JSON or generic download errors', async () => {
    const store = useBearer();
    store.set('expired');
    mockRequests(Response.json({ error: { code: 'EXPIRED', message: 'Expired' } }, { status: 401 }),
      new Response('Unavailable', { status: 503 }));
    await expect(downloadApiBlob('/admin/guide')).rejects.toMatchObject({ code: 'EXPIRED', message: 'Expired', status: 401 });
    expect(store.get()).toBeNull();
    await expect(downloadApiBlob('/admin/guide')).rejects.toMatchObject({ code: 'DOWNLOAD_FAILED', status: 503 });
  });
});
