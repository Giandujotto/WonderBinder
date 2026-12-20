import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { REQUEST_HEADERS } from './net';

/**
 * YGOPRODeck asks apps not to load its images straight from its servers every time, but to download
 * them once. Its images are kept in the app cache and shown from there afterwards.
 */
const MIRRORED = /^https:\/\/images\.ygoprodeck\.com\/images\/(.+)$/i;

const downloads = new Map<string, Promise<string | null>>();

function cacheFile(path: string) {
  const directory = new Directory(Paths.cache, 'ygo-images');
  if (!directory.exists) directory.create({ intermediates: true });
  return new File(directory, path.replace(/[^a-z0-9.]+/gi, '_'));
}

/** The local copy of an image when it is already there, otherwise null. */
function localCopy(uri: string): string | null {
  const match = uri.match(MIRRORED);
  if (!match) return null;
  try {
    const file = cacheFile(match[1]);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

function download(uri: string, path: string): Promise<string | null> {
  let pending = downloads.get(uri);
  if (!pending) {
    pending = (async () => {
      const target = cacheFile(path);
      if (target.exists) return target.uri;
      const file = await File.downloadFileAsync(uri, target, { headers: REQUEST_HEADERS, idempotent: true });
      return file.uri;
    })().catch((error) => {
      console.warn('Unable to cache image', error);
      return null;
    }).finally(() => downloads.delete(uri));
    downloads.set(uri, pending);
  }
  return pending;
}

/** The image to show: a local copy for mirrored catalogs (downloaded once), the URL for everything else. */
export function useLocalImage(uri: string | null | undefined): string | null | undefined {
  const path = Platform.OS !== 'web' && uri ? uri.match(MIRRORED)?.[1] ?? null : null;
  // Checked once per image, not on every render.
  const cachedNow = useMemo(() => (path && uri ? localCopy(uri) : null), [path, uri]);
  const [downloaded, setDownloaded] = useState<{ uri: string; local: string | null } | null>(null);

  useEffect(() => {
    if (!path || !uri || cachedNow) return;
    let active = true;
    void download(uri, path).then((local) => { if (active) setDownloaded({ uri, local }); });
    return () => { active = false; };
  }, [uri, path, cachedNow]);

  if (!path) return uri;
  if (cachedNow) return cachedNow;
  if (downloaded && downloaded.uri === uri) return downloaded.local ?? uri;
  return null;
}
