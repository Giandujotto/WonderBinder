import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

export type ExportFile = { name: string; mimeType: string; content: string };

/** "2026-12-22": file names sort by date. */
export const fileDay = (now = new Date()) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

const wasCanceled = (error: unknown) => /cancel/i.test(error instanceof Error ? `${error.name} ${error.message}` : String(error));

/** Opens the share sheet (Drive, mail, chats…). */
export async function shareFile({ name, mimeType, content }: ExportFile): Promise<void> {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
}

/** Saves the file in a folder the user picks. False when they change their mind. */
export async function saveFile({ name, mimeType, content }: ExportFile): Promise<boolean> {
  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (wasCanceled(error)) return false;
    throw error;
  }
  await directory.createFile(name, mimeType).write(content);
  return true;
}

/** The text of a file the user picks, or null when they change their mind. */
export async function pickTextFile(): Promise<string | null> {
  // Any type: some apps lose the one of .json files, which could then not be chosen.
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  // Far above any real collection: a video picked by mistake must not fill the memory.
  if (picked.result.size > 100 * 1024 * 1024) throw new Error('Questo file non è un backup di WonderBinder.');
  return picked.result.text();
}
