import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureAudioRecorder, microphoneSupported, startAudioRecording } from './audio-recorder';
import { microphoneSupported as partnerSupported, startRecording } from './partner-media';

afterEach(() => {
  configureAudioRecorder();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function webDevices() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const start = vi.fn();
  const stop = vi.fn();
  let current!: Recorder;
  class Recorder {
    static isTypeSupported(type: string) { return type === 'audio/mp4'; }
    state = 'inactive';
    mimeType: string;
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    onerror?: () => void;

    constructor(source: unknown, options?: { mimeType: string }) {
      expect(source).toBe(stream);
      this.mimeType = options?.mimeType ?? 'audio/webm';
      current = this;
    }

    start(timeslice?: number) {
      start(timeslice);
      this.state = 'recording';
    }

    stop() {
      stop();
      this.state = 'inactive';
      void Promise.resolve().then(() => {
        this.ondataavailable?.({ data: new Blob(['end']) });
        this.onstop?.();
      });
    }
  }
  vi.stubGlobal('MediaRecorder', Recorder);
  const close = vi.fn(async () => {});
  const analyser = { fftSize: 0, getByteTimeDomainData: (data: Uint8Array) => data.fill(160) };
  const createAnalyser = vi.fn(() => analyser);
  vi.stubGlobal('AudioContext', class {
    createAnalyser = createAnalyser;
    createMediaStreamSource() { return { connect: vi.fn() }; }
    close = close;
  });
  const cancelFrame = vi.fn();
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 42));
  vi.stubGlobal('cancelAnimationFrame', cancelFrame);
  return { getUserMedia, recorder: () => current, start, stop, track, close, cancelFrame, createAnalyser };
}

describe('audio recorder adapter', () => {
  it('routes student and partner recording through an injected native adapter', async () => {
    vi.stubGlobal('navigator', undefined);
    const session = { mimeType: 'audio/mp4', stop: async () => new Blob(), cancel: vi.fn() };
    const start = vi.fn(async () => session);
    configureAudioRecorder({ isSupported: () => true, start });
    expect(microphoneSupported()).toBe(true);
    expect(partnerSupported()).toBe(true);
    const options = { preferredMimeTypes: ['audio/mp4'] };
    expect(await startAudioRecording(options)).toBe(session);
    expect(start).toHaveBeenCalledWith(options);
    const onLevel = vi.fn();
    expect(await startRecording(onLevel)).toBe(session);
    expect(start).toHaveBeenLastCalledWith({
      audioConstraints: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      timesliceMs: 1000, onLevel,
    });
    configureAudioRecorder();
    expect(partnerSupported()).toBe(false);
  });

  it('reports unsupported environments and preserves permission errors', async () => {
    const devices = webDevices();
    const denied = new DOMException('denied', 'NotAllowedError');
    devices.getUserMedia.mockRejectedValueOnce(denied);
    await expect(startAudioRecording()).rejects.toBe(denied);
    vi.stubGlobal('MediaRecorder', undefined);
    expect(microphoneSupported()).toBe(false);
    await expect(startAudioRecording()).rejects.toThrow('此瀏覽器未能錄音');
    expect(devices.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('chooses a supported MIME type and waits for the final chunk without creating a level meter', async () => {
    const devices = webDevices();
    expect(microphoneSupported()).toBe(true);
    const session = await startAudioRecording({ preferredMimeTypes: ['audio/webm', 'audio/mp4'] });
    expect(devices.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(session.mimeType).toBe('audio/mp4');
    devices.recorder().ondataavailable?.({ data: new Blob(['start']) });
    const blob = await session.stop();
    expect(await blob.text()).toBe('startend');
    expect(blob.type).toBe('audio/mp4');
    expect(await session.stop()).toBe(blob);
    expect(devices.createAnalyser).not.toHaveBeenCalled();
    expect(devices.stop).toHaveBeenCalledTimes(1);
    expect(devices.track.stop).toHaveBeenCalledTimes(1);
  });

  it('auto-stops once and keeps the final blob available', async () => {
    vi.useFakeTimers();
    const devices = webDevices();
    const session = await startAudioRecording({ maxDurationMs: 120000 });
    vi.advanceTimersByTime(119999);
    expect(devices.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(devices.track.stop).toHaveBeenCalledOnce();
    expect(await (await session.stop()).text()).toBe('end');
    expect(devices.stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['stop', 'cancel', 'error', 'stop exception'])('releases all Web resources on %s', async action => {
    vi.useFakeTimers();
    const devices = webDevices();
    const onLevel = vi.fn();
    const session = await startAudioRecording({
      onLevel, maxDurationMs: 10000, timesliceMs: 1000, audioConstraints: { echoCancellation: true },
    });
    expect(devices.getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: true } });
    expect(devices.start).toHaveBeenCalledWith(1000);
    expect(onLevel).toHaveBeenCalledWith(0.8);
    if (action === 'cancel') {
      session.cancel();
      session.cancel();
      await expect(session.stop()).rejects.toMatchObject({ name: 'AbortError' });
    } else if (action === 'stop') {
      expect((await session.stop()).type).toBe('audio/webm');
    } else {
      if (action === 'error') devices.recorder().onerror?.();
      else devices.stop.mockImplementation(() => { throw new Error('failed'); });
      await expect(session.stop()).rejects.toThrow('錄音中斷');
    }
    expect(onLevel).toHaveBeenLastCalledWith(0);
    expect(devices.track.stop).toHaveBeenCalledOnce();
    expect(devices.cancelFrame).toHaveBeenCalledWith(42);
    expect(devices.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up if recorder startup fails after microphone access', async () => {
    const devices = webDevices();
    devices.start.mockImplementation(() => { throw new Error('cannot start'); });
    await expect(startAudioRecording({ onLevel: vi.fn() })).rejects.toThrow('cannot start');
    expect(devices.track.stop).toHaveBeenCalledOnce();
    expect(devices.close).toHaveBeenCalledOnce();
    expect(devices.cancelFrame).toHaveBeenCalledWith(42);
  });
});
