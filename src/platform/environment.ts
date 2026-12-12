function webOrigin(value?: string): string {
  if (!value || !/^https?:\/\//i.test(value.trim())) return '';
  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
}

export function resolvePublicWebOrigin(
  envPublicOrigin = import.meta.env.VITE_PUBLIC_WEB_ORIGIN as string | undefined,
  envApiBase = import.meta.env.VITE_API_BASE_URL as string | undefined,
  locationOrigin = typeof window === 'undefined' ? undefined : window.location.origin,
): string {
  return webOrigin(envPublicOrigin) || webOrigin(envApiBase) || webOrigin(locationOrigin);
}

function withoutLeadingSlashes(path: string): string {
  return path.replace(/^[/\\]+/, '');
}

export function buildPublicWebUrl(path: string): string {
  return resolvePublicWebOrigin() + '/' + withoutLeadingSlashes(path);
}

export function publicAssetUrl(assetPath: string, baseUrl = import.meta.env.BASE_URL): string {
  if (/^(?:https?|blob|data):/i.test(assetPath)) return assetPath;
  return baseUrl.replace(/\/+$/, '') + '/' + withoutLeadingSlashes(assetPath);
}

type PlatformAction = (value: string) => void | boolean | Promise<void | boolean>;
let externalOpener: PlatformAction | undefined;
let clipboardWriter: PlatformAction | undefined;

export function configureExternalUrlOpener(opener?: PlatformAction): void {
  externalOpener = opener;
}

export async function openExternalUrl(url: string): Promise<boolean> {
  if (!webOrigin(url)) return false;
  try {
    if (externalOpener) return (await externalOpener(url)) !== false;
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

export function configureClipboardWriter(writer?: PlatformAction): void {
  clipboardWriter = writer;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (clipboardWriter) return (await clipboardWriter(text)) !== false;
    if (!globalThis.navigator?.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function reloadToAppRoot(protocol = window.location.protocol, routerMode = import.meta.env.VITE_ROUTER_MODE as string | undefined): void {
  if (protocol === 'file:' || routerMode?.trim().toLowerCase() === 'hash') {
    window.location.hash = '#/';
    window.location.reload();
  } else {
    window.location.assign(publicAssetUrl(''));
  }
}

export function shouldStartMockWorker(apiMode?: string, protocol?: string): boolean {
  return apiMode !== 'real' && (protocol === 'http:' || protocol === 'https:');
}
