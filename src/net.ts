import { Platform } from 'react-native';
import type { ImageSourcePropType } from 'react-native';

/**
 * Identifies the app to the free catalogs. Scryfall's image server answers 400 to Android's default
 * "okhttp" User-Agent, so every remote image and download sends this one instead.
 */
export const APP_USER_AGENT = 'WonderBinder/1.0 (card collection app)';

export const REQUEST_HEADERS: Record<string, string> = Platform.OS === 'web' ? {} : { 'User-Agent': APP_USER_AGENT };

/** Image source with the app's User-Agent for remote images; local files need no headers. */
export function imageSource(uri: string): ImageSourcePropType {
  return /^https?:/i.test(uri) ? { uri, headers: REQUEST_HEADERS } : { uri };
}
