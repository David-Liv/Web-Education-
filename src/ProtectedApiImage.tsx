import { useEffect, useState } from 'react';
import { apiUrl, downloadApiBlob } from './api/client';
import { ui } from './i18n';
import { isBearerAuthMode } from './platform/auth';

interface ApiImageProps {
  apiPath: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  isPublic?: boolean;
}

export function ProtectedApiImage({ apiPath, isPublic, ...image }: ApiImageProps) {
  if (!isBearerAuthMode() && isPublic === true) {
    return <img src={apiUrl(apiPath)} {...image} />;
  }
  return <BlobImage key={apiPath} apiPath={apiPath} {...image} />;
}

function BlobImage({ apiPath, ...image }: Omit<ApiImageProps, 'isPublic'>) {
  const [url, setUrl] = useState<string | null>();

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void downloadApiBlob(apiPath, controller.signal).then(({ blob }) => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (!controller.signal.aborted) setUrl(null);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [apiPath]);

  if (!url) return <span>{url === null ? ui('暫時未能載入圖片') : ui('正在讀取圖片…')}</span>;
  return <img src={url} {...image} />;
}
