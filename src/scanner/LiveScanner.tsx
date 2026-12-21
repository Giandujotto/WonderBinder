import { useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { Camera, CommonResolutions, useCameraDevice, useCameraPermission, useFrameOutput, type Frame } from 'react-native-vision-camera';
import { useTextRecognition, type Text } from 'react-native-vision-camera-ocr-plus';
import { scheduleOnRN } from 'react-native-worklets';
import type { OcrLine } from './ocr';

/**
 * Time between two texts handed to the app. The OCR answers with its latest finished result, so
 * at this pace almost every text comes from a new frame, and identifying a card never piles up.
 */
const READ_INTERVAL_MS = 300;

/** Zoom steps as camera zoom factors (1 = no zoom), capped at what the phone allows. */
export const ZOOM_FACTORS = [1, 1.5, 2] as const;

export function useScannerPermission() {
  const { hasPermission, requestPermission } = useCameraPermission();
  return { granted: hasPermission, request: requestPermission };
}

function toLines(text: Text): OcrLine[] {
  return text.blocks.flatMap((block) => block.lines.map((line) => ({
    text: line.lineText.trim(),
    top: line.lineFrame.y,
    left: line.lineFrame.x,
    height: line.lineFrame.height,
  }))).filter((line) => line.text);
}

/**
 * The camera preview, read continuously: ML Kit reads the text of the live frames on the device,
 * with no photo taken or saved, and `onLines` receives the lines a few times a second.
 */
export function LiveScanner({ active, torch, zoomStep, onLines, onReady }: {
  active: boolean;
  torch: boolean;
  zoomStep: number;
  onLines: (lines: OcrLine[]) => void;
  onReady?: () => void;
  /** Only the web version calls it: there is no live recognition in the browser. */
  onUnavailable?: () => void;
}) {
  const device = useCameraDevice('back');
  // Every other frame goes to ML Kit while it is free; the rest are dropped at once.
  const { scanText } = useTextRecognition({ language: 'latin', frameSkipThreshold: 2 });

  const deliver = useCallback((text: Text) => onLines(toLines(text)), [onLines]);

  const frameOutput = useFrameOutput({
    // 1440×1920: enough pixels for the small code at the bottom of the card.
    targetResolution: CommonResolutions.FHD_4_3,
    // The OCR plugin needs RGB frames on Android.
    pixelFormat: 'rgb',
    onFrame: useCallback((frame: Frame) => {
      'worklet';
      try {
        const text = scanText(frame);
        const now = Date.now();
        const state = globalThis as unknown as { __wbLastRead?: number };
        if (now - (state.__wbLastRead ?? 0) >= READ_INTERVAL_MS) {
          state.__wbLastRead = now;
          scheduleOnRN(deliver, text);
        }
      } catch {
        // A frame ML Kit could not read: the next one will do.
      } finally {
        frame.dispose();
      }
    }, [scanText, deliver]),
  });

  if (!device) return null;
  const zoom = Math.min(Math.max(ZOOM_FACTORS[zoomStep] ?? 1, device.minZoom), device.maxZoom);
  return (
    <Camera
      style={StyleSheet.absoluteFill}
      device={device}
      isActive={active}
      outputs={[frameOutput]}
      zoom={zoom}
      torchMode={torch ? 'on' : 'off'}
      // Tap on the code to bring it into focus.
      enableNativeTapToFocusGesture
      onPreviewStarted={onReady}
      onError={(error) => console.warn('Camera error', error)}
    />
  );
}
