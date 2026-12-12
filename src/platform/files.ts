import { downloadApiBlob } from '../api/client';

export interface FileSaver {
  saveBlob(blob: Blob, filename: string): Promise<void> | void;
}

const webFileSaver: FileSaver = {
  saveBlob(blob, filename) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    let clicked = false;
    try {
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      clicked = true;
    } finally {
      a.remove();
      if (clicked) setTimeout(() => URL.revokeObjectURL(url), 1000);
      else URL.revokeObjectURL(url);
    }
  },
};

let activeSaver = webFileSaver;

export function configureFileSaver(saver?: FileSaver): void {
  activeSaver = saver ?? webFileSaver;
}

export async function saveBlob(blob: Blob, filename: string): Promise<void> {
  await activeSaver.saveBlob(blob, filename);
}

export function saveTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): Promise<void> {
  return saveBlob(new Blob([content], { type: mimeType }), filename);
}

export async function downloadApiFile(path: string, fallbackFilename: string, signal?: AbortSignal): Promise<string> {
  const { blob, filename } = await downloadApiBlob(path, signal);
  const resolved = filename || fallbackFilename;
  await saveBlob(blob, resolved);
  return resolved;
}
