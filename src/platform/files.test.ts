import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiUrl } from '../api/client';
import { configureFileSaver, downloadApiFile, saveBlob, saveTextFile, type FileSaver } from './files';

afterEach(() => {
  configureFileSaver();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function captureSaves() {
  const save = vi.fn<FileSaver['saveBlob']>();
  configureFileSaver({ saveBlob: save });
  return save;
}

describe('saveTextFile', () => {
  it.each([undefined, 'application/json;charset=utf-8'])('saves UTF-8 content with MIME type %s', async mimeType => {
    const save = captureSaves();
    const text = '{"title":"學習紀錄"}';
    await saveTextFile('record.txt', text, mimeType);
    expect(save).toHaveBeenCalledOnce();
    const [blob, filename] = save.mock.calls[0];
    expect(filename).toBe('record.txt');
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe(mimeType ?? 'text/plain;charset=utf-8');
    expect(await blob.text()).toBe(text);
  });
});

describe('downloadApiFile', () => {
  it.each([
    ['attachment; filename="guide.md"', 'guide.md'],
    ["attachment; filename=guide.md; filename*=UTF-8''%E6%8C%87%E5%8D%97.md", '指南.md'],
    [undefined, 'fallback.md'],
  ])('resolves Content-Disposition %s to %s', async (disposition, expected) => {
    const save = captureSaves();
    const signal = new AbortController().signal;
    const headers = new Headers();
    if (disposition) headers.set('Content-Disposition', disposition);
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('guide content', { headers }));
    vi.stubGlobal('fetch', request);

    await expect(downloadApiFile('/admin/guide', 'fallback.md', signal)).resolves.toBe(expected);
    expect(request).toHaveBeenCalledWith(apiUrl('/admin/guide'), expect.objectContaining({ signal }));
    expect(save).toHaveBeenCalledOnce();
    const [blob, filename] = save.mock.calls[0];
    expect(filename).toBe(expected);
    expect(await blob.text()).toBe('guide content');
  });

  it.each([401, 500])('propagates HTTP %i as ApiError without saving', async status => {
    const save = captureSaves();
    vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'DENIED', message: 'Denied' } }, { status }));
    const result = downloadApiFile('/admin/guide', 'fallback.md');
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({ status, code: 'DENIED' });
    expect(save).not.toHaveBeenCalled();
  });

  it('propagates asynchronous saver failures', async () => {
    vi.stubGlobal('fetch', async () => new Response('guide content'));
    captureSaves().mockRejectedValue(new Error('Save failed'));
    await expect(downloadApiFile('/admin/guide', 'guide.md')).rejects.toThrow('Save failed');
  });
});

function stubBrowser() {
  vi.useFakeTimers();
  const anchor = { href: '', download: '', rel: '', style: { display: '' }, click: vi.fn(), remove: vi.fn() };
  const createElement = vi.fn(() => anchor);
  const appendChild = vi.fn();
  vi.stubGlobal('document', { createElement, body: { appendChild } });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { anchor, createElement, appendChild, create, revoke };
}

describe('default web saver', () => {
  it('clicks and removes a hidden download link, then releases its URL after one second', async () => {
    const { anchor, createElement, appendChild, create, revoke } = stubBrowser();
    const blob = new Blob(['content']);
    await saveBlob(blob, 'report.pdf');

    expect(create).toHaveBeenCalledWith(blob);
    expect(createElement).toHaveBeenCalledWith('a');
    expect(anchor).toMatchObject({ href: 'blob:test', download: 'report.pdf', rel: 'noopener', style: { display: 'none' } });
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(anchor.remove).toHaveBeenCalledOnce();
    expect(appendChild).toHaveBeenCalledBefore(anchor.click);
    expect(anchor.click).toHaveBeenCalledBefore(anchor.remove);
    vi.advanceTimersByTime(999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
  });

  it('removes the link and revokes immediately if clicking fails', async () => {
    const { anchor, revoke } = stubBrowser();
    anchor.click.mockImplementation(() => { throw new Error('Click failed'); });
    await expect(saveBlob(new Blob(), 'report.pdf')).rejects.toThrow('Click failed');
    expect(anchor.remove).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
    expect(vi.getTimerCount()).toBe(0);
  });
});
