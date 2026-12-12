import { afterEach, describe, expect, it } from 'vitest';
import { api, downloadApiBlob, parseContentDispositionFilename } from '../api/client';
import {
  AUTH_TOKEN_STORAGE_KEY, authTokenStore, configureAuthAdapter, createNoopAuthTokenStore,
  createStorageAuthTokenStore, getAuthMode, isBearerAuthMode, resolveAuthMode,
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
