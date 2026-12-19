import { Platform } from 'react-native';

export type OcrLine = { text: string; top: number; left: number; height: number };

/**
 * Reads the text printed on a card photo with Google ML Kit, on the device and offline.
 * Returns null where ML Kit is unavailable: on the web and in Expo Go (it needs a development build).
 */
export async function readCardText(imageUri: string): Promise<OcrLine[] | null> {
  if (Platform.OS === 'web') return null;
  try {
    const { recognizeText } = await import('@infinitered/react-native-mlkit-text-recognition');
    const result = await recognizeText(imageUri);
    return result.blocks.flatMap((block) => block.lines.map((line) => ({
      text: line.text.trim(),
      top: line.frame.top,
      left: line.frame.left,
      height: line.frame.bottom - line.frame.top,
    }))).filter((line) => line.text);
  } catch (error) {
    console.warn('Text recognition unavailable', error);
    return null;
  }
}
