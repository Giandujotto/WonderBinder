import { Platform } from 'react-native';

/**
 * Identifies the app to the free catalogs. Scryfall's image server answers 400 to Android's default
 * "okhttp" User-Agent, so every remote image and download sends this one instead.
 */
export const APP_USER_AGENT = 'WonderBinder/1.0 (card collection app)';

export const REQUEST_HEADERS: Record<string, string> = Platform.OS === 'web' ? {} : { 'User-Agent': APP_USER_AGENT };

/** Fade of a picture that has just loaded, in ms. None in the browser, where it can leave the picture invisible for seconds. */
export const imageFade = (duration: number) => (Platform.OS === 'web' ? 0 : duration);

/**
 * Image source with the app's User-Agent for remote images; local files need no headers. In the browser
 * even empty headers make expo-image fetch the picture, which servers without CORS refuse.
 */
export function imageSource(uri: string): { uri: string; headers?: Record<string, string> } {
  return Platform.OS !== 'web' && /^https?:/i.test(uri) ? { uri, headers: REQUEST_HEADERS } : { uri };
}
