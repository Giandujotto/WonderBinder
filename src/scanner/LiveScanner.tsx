import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, StyleSheet } from 'react-native';
import { Camera, CommonResolutions, useCameraDevice, useCameraPermission, useFrameOutput, type Frame } from 'react-native-vision-camera';
import type { Text } from 'react-native-vision-camera-ocr-plus';
// Not re-exported by the package index; its hook would throw during render if ML Kit fails.
import { createTextRecognitionPlugin } from 'react-native-vision-camera-ocr-plus/src/scanText';
import { scheduleOnRN } from 'react-native-worklets';
import { areaInImage, isInArea, type Area, type OcrLine, type ScanRead } from './ocr';
import { readStarPatch } from './star';

/**
 * Time between two texts handed to the app. The OCR answers with its latest finished result, so
 * at this pace almost every text comes from a new frame, and identifying a card never piles up.
 */
const READ_INTERVAL_MS = 300;

/** Zoom steps as camera zoom factors (1 = no zoom), capped at what the phone allows. */
export const ZOOM_FACTORS = [1, 1.5, 2] as const;

export function useScannerPermission() {
  const { hasPermission, requestPermission } = useCameraPermission();
  const [refused, setRefused] = useState(false);
  const request = async () => {
    // Refused for good: Android no longer asks, only the system settings can change it.
    if (refused) { await Linking.openSettings(); return; }
    setRefused(!(await requestPermission()));
  };
  return { granted: hasPermission, refused, request };
}

/** The lines inside the area: the cards around the one in the frame are left out. */
function toLines(text: Text, area: Area | null): OcrLine[] {
  return text.blocks.flatMap((block) => block.lines.filter((line) => isInArea(line.lineFrame.boundingCenterX, line.lineFrame.boundingCenterY, area)).map((line) => ({
    text: line.lineText.trim(),
    // From the centre: the plugin's x and y are not the top-left corner on Android.
    top: line.lineFrame.boundingCenterY - line.lineFrame.height / 2,
    left: line.lineFrame.boundingCenterX - line.lineFrame.width / 2,
    height: line.lineFrame.height,
  }))).filter((line) => line.text);
}

/**
 * The camera preview, read continuously: ML Kit reads the text of the live frames on the device,
 * with no photo taken or saved, and `onRead` receives the lines a few times a second.
 */
export function LiveScanner({ active, torch, zoomStep, findStar, frameArea, onRead, onReady, onUnavailable }: {
  active: boolean;
  torch: boolean;
  zoomStep: number;
  /** One Piece: also look for the star of alternate arts next to the code. */
  findStar?: boolean;
  /** The frame drawn over the preview, and the size of the preview: only the text in it is read. */
  frameArea: { frame: Area; screen: { width: number; height: number } } | null;
  onRead: (read: ScanRead) => void;
  onReady?: () => void;
  /** Called when text recognition cannot start (always in the browser). */
  onUnavailable?: () => void;
}) {
  const device = useCameraDevice('back');
  // Every other frame goes to ML Kit while it is free; the rest are dropped at once.
  // Created here rather than with useTextRecognition: if ML Kit cannot start, the scanner says so
  // instead of closing the app.
  const plugin = useMemo(() => {
    try {
      return createTextRecognitionPlugin({ language: 'latin', frameSkipThreshold: 2 });
    } catch (error) {
      console.warn('Text recognition unavailable', error);
      return null;
    }
  }, []);
  const scanText = plugin?.scanText;
  useEffect(() => { if (!plugin) onUnavailable?.(); }, [plugin, onUnavailable]);

  const deliver = useCallback((text: Text, star: number[] | null, area: Area | null) => onRead({ lines: toLines(text, area), star }), [onRead]);

  const frameOutput = useFrameOutput({
    // 1440×1920: enough pixels for the small code at the bottom of the card.
    targetResolution: CommonResolutions.FHD_4_3,
    // The OCR plugin needs RGB frames on Android.
    pixelFormat: 'rgb',
    onFrame: useCallback((frame: Frame) => {
      'worklet';
      try {
        if (!scanText) return;
        const text = scanText(frame);
        const now = Date.now();
        const state = globalThis as unknown as { __wbLastRead?: number };
        if (now - (state.__wbLastRead ?? 0) >= READ_INTERVAL_MS) {
          state.__wbLastRead = now;
          // The text is in upright coordinates, the frame has the size of the sensor's.
          const sideways = frame.orientation === 'left' || frame.orientation === 'right';
          const area = frameArea ? areaInImage(frameArea.frame, frameArea.screen, { width: sideways ? frame.height : frame.width, height: sideways ? frame.width : frame.height }) : null;
          let star: number[] | null = null;
          if (findStar) {
            try {
              star = readStarPatch(frame, text, area);
            } catch {
              // Pixels not readable on this phone: the version is checked by hand in the review.
            }
          }
          scheduleOnRN(deliver, text, star, area);
        }
      } catch {
        // A frame ML Kit could not read: the next one will do.
      } finally {
        frame.dispose();
      }
    }, [scanText, deliver, findStar, frameArea]),
  });

  if (!device || !plugin) return null;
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
