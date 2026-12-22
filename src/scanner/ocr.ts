/** A line of text read on the card: its text and where it sits in the frame (upright, in pixels). */
export type OcrLine = { text: string; top: number; left: number; height: number };

/**
 * What was read in one frame. `star` holds grey pixels next to a One Piece code (see star.ts), or is
 * missing when no code was found in the frame.
 */
export type ScanRead = { lines: OcrLine[]; star?: number[] | null };
