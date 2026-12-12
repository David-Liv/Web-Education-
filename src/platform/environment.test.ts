import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPublicWebUrl, configureClipboardWriter, configureExternalUrlOpener, copyText,
  openExternalUrl, publicAssetUrl, reloadToAppRoot, resolvePublicWebOrigin, shouldStartMockWorker,
} from './environment';

afterEach(() => {
  configureExternalUrlOpener();
  configureClipboardWriter();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('public Web links and packaged assets', () => {
  it('prefers a public domain over an API endpoint and strips credentials, paths and trailing slashes', () => {
    const api = 'https://api.example.com:8443/api/v1';
    expect(resolvePublicWebOrigin('https://learn.example.com/', api, 'http://localhost')).toBe('https://learn.example.com');
    expect(resolvePublicWebOrigin('invalid', api, 'file://')).toBe('https://api.example.com:8443');
    expect(resolvePublicWebOrigin('https://', '/api/v1', 'http://localhost:5173')).toBe('http://localhost:5173');
    expect(resolvePublicWebOrigin('', 'https://name:pass@example.com/path', '')).toBe('https://example.com');
  });

  it.each(['file://', 'capacitor://localhost', 'tauri://localhost', 'null', 'ftp://example.com'])('never shares %s', origin => {
    vi.stubGlobal('window', { location: { origin } });
    vi.stubEnv('VITE_PUBLIC_WEB_ORIGIN', origin);
    vi.stubEnv('VITE_API_BASE_URL', '/api/v1');
    expect(resolvePublicWebOrigin()).toBe('');
    expect(buildPublicWebUrl('//forum/post/a')).toBe('/forum/post/a');
  });

  it('builds a public link in a shell with an absolute API base or a Web override', () => {
    vi.stubEnv('VITE_PUBLIC_WEB_ORIGIN', '');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com/api/v1/');
    expect(buildPublicWebUrl('forum/post/42')).toBe('https://api.example.com/forum/post/42');
    vi.stubEnv('VITE_PUBLIC_WEB_ORIGIN', 'https://www.example.com/');
    expect(buildPublicWebUrl('/forum/post/42')).toBe('https://www.example.com/forum/post/42');
  });

  it('joins root, relative, subdirectory and CDN asset bases once', () => {
    expect(publicAssetUrl('/audio/listening-demo.wav', '/')).toBe('/audio/listening-demo.wav');
    expect(publicAssetUrl('/audio/listening-demo.wav', './')).toBe('./audio/listening-demo.wav');
    expect(publicAssetUrl('///guide/a.png', '/app//')).toBe('/app/guide/a.png');
    expect(publicAssetUrl('favicon.svg', 'https://cdn.example.com')).toBe('https://cdn.example.com/favicon.svg');
    expect(publicAssetUrl('', './')).toBe('./');
    for (const url of ['http://a/x', 'HTTPS://b/y', 'blob:file:///id', 'data:image/png;base64,abc']) {
      expect(publicAssetUrl(url, './')).toBe(url);
    }
  });
});

describe('platform actions', () => {
  it('opens only HTTP(S) links with an isolated browsing context', async () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    for (const url of ['javascript:alert(1)', 'file:///a', 'data:,x', '/local', '//host', 'http://']) {
      expect(await openExternalUrl(url)).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
    expect(await openExternalUrl('https://example.com')).toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
    open.mockImplementation(() => { throw new Error('blocked'); });
    expect(await openExternalUrl('http://example.com')).toBe(false);
  });

  it('supports native openers and contains rejected opens', async () => {
    const opener = vi.fn(async () => true);
    configureExternalUrlOpener(opener);
    expect(await openExternalUrl('http://example.com')).toBe(true);
    expect(opener).toHaveBeenCalledWith('http://example.com');
    opener.mockRejectedValueOnce(new Error('denied'));
    expect(await openExternalUrl('https://example.com')).toBe(false);
    configureExternalUrlOpener();
    vi.stubGlobal('window', undefined);
    expect(await openExternalUrl('http://example.com')).toBe(false);
  });

  it('reports clipboard success, missing APIs, exceptions and rejected writes', async () => {
    vi.stubGlobal('navigator', undefined);
    expect(await copyText('a')).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(await copyText('a')).toBe(false);
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('value')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('value');
    writeText.mockRejectedValueOnce(new Error('denied'));
    expect(await copyText('b')).toBe(false);
    configureClipboardWriter(() => { throw new Error('failed'); });
    expect(await copyText('c')).toBe(false);
    configureClipboardWriter(async () => false);
    expect(await copyText('d')).toBe(false);
    configureClipboardWriter(async () => {});
    expect(await copyText('e')).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('reloads hash and file routes at the root and assigns the Web base for browser routes', () => {
    const location = { hash: '#/old', protocol: 'file:', reload: vi.fn(), assign: vi.fn() };
    vi.stubGlobal('window', { location });
    reloadToAppRoot('file:', 'browser');
    expect(location.hash).toBe('#/');
    location.hash = '#/old';
    reloadToAppRoot('capacitor:', 'hash');
    expect(location.hash).toBe('#/');
    expect(location.reload).toHaveBeenCalledTimes(2);
    expect(location.assign).not.toHaveBeenCalled();
    vi.stubEnv('BASE_URL', '/web/');
    location.protocol = 'https:';
    vi.stubEnv('VITE_ROUTER_MODE', 'browser');
    reloadToAppRoot();
    expect(location.assign).toHaveBeenCalledWith('/web/');
  });

  it('starts MSW only on Web demo protocols', () => {
    for (const protocol of ['http:', 'https:']) {
      expect(shouldStartMockWorker(undefined, protocol)).toBe(true);
      expect(shouldStartMockWorker('mock', protocol)).toBe(true);
      expect(shouldStartMockWorker('real', protocol)).toBe(false);
    }
    for (const protocol of [undefined, 'file:', 'tauri:', 'capacitor:', 'blob:']) {
      expect(shouldStartMockWorker('mock', protocol)).toBe(false);
    }
  });
});
