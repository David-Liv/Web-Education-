export interface AudioRecordingOptions {
  preferredMimeTypes?: readonly string[];
  audioConstraints?: MediaTrackConstraints;
  timesliceMs?: number;
  maxDurationMs?: number;
  onLevel?: (level: number) => void;
}

export interface AudioRecordingSession {
  stop(): Promise<Blob>;
  cancel(): void;
  readonly mimeType: string;
}

export interface AudioRecorderAdapter {
  isSupported(): boolean;
  start(options?: AudioRecordingOptions): Promise<AudioRecordingSession>;
}

const webRecorder: AudioRecorderAdapter = {
  isSupported() {
    return typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined';
  },
  async start(options = {}) {
    if (!this.isSupported()) throw new Error('此瀏覽器未能錄音；你可以改為輸入文字，或上傳音訊檔案。');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: options.audioConstraints ?? true });
    const { onLevel, maxDurationMs, timesliceMs } = options;
    let context: AudioContext | undefined;
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let released = false;

    function release() {
      if (released) return;
      released = true;
      if (timer !== undefined) clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      stream.getTracks().forEach(track => track.stop());
      if (context) void context.close().catch(() => {});
      onLevel?.(0);
    }

    try {
      const preferred = options.preferredMimeTypes?.find(type => MediaRecorder.isTypeSupported?.(type));
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      const chunks: Blob[] = [];
      const mimeType = () => recorder.mimeType || chunks[0]?.type || preferred || 'audio/webm';
      let resolve!: (blob: Blob) => void;
      let reject!: (error: Error) => void;
      const result = new Promise<Blob>((ok, fail) => { resolve = ok; reject = fail; });
      // An error can arrive before the caller requests the result, or during cancellation.
      void result.catch(() => {});
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        release();
        resolve(new Blob(chunks, { type: mimeType() }));
      };
      function abort(error: Error) {
        recorder.onstop = recorder.onerror = recorder.ondataavailable = null;
        reject(error);
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          // A failed recorder may already be shutting down.
        } finally {
          release();
        }
      }
      recorder.onerror = () => abort(new Error('錄音中斷，請再試一次'));

      function stop() {
        if (!released) {
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {
            abort(new Error('錄音中斷，請再試一次'));
          }
          // The last dataavailable and stop events are queued asynchronously.
          release();
        }
        return result;
      }

      if (onLevel && typeof AudioContext !== 'undefined' && typeof requestAnimationFrame === 'function') {
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        context.createMediaStreamSource(stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const tick = () => {
          if (released) return;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const value of samples) sum += ((value - 128) / 128) ** 2;
          onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 3.2));
          if (!released) frame = requestAnimationFrame(tick);
        };
        tick();
      }
      if (timesliceMs === undefined) recorder.start();
      else recorder.start(timesliceMs);
      if (maxDurationMs !== undefined && maxDurationMs > 0) timer = setTimeout(stop, maxDurationMs);
      return {
        get mimeType() { return mimeType(); },
        stop,
        cancel: () => abort(new DOMException('Recording cancelled', 'AbortError')),
      };
    } catch (error) {
      release();
      throw error;
    }
  },
};

let activeRecorder = webRecorder;

export function configureAudioRecorder(adapter?: AudioRecorderAdapter): void {
  activeRecorder = adapter ?? webRecorder;
}

export function microphoneSupported(): boolean {
  return activeRecorder.isSupported();
}

export function startAudioRecording(options?: AudioRecordingOptions): Promise<AudioRecordingSession> {
  return activeRecorder.start(options);
}
