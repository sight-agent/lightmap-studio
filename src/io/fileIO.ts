import { deserializeScene, serializeScene, suggestedJsonFilename } from '../core/serialization';
import type { SceneData } from '../core/types';

// Minimal typings for File System Access API (available on Chrome / Edge on Windows)
interface FileSystemWritableFileStreamLike {
  write(data: string | Blob): Promise<void>;
  close(): Promise<void>;
}

export interface FileSystemFileHandleLike {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FileSystemWritableFileStreamLike>;
}

interface WindowWithFSAA extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandleLike>;
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandleLike[]>;
}

export interface LoadedImageResult {
  blob: Blob;
  name: string;
  width: number;
  height: number;
  objectUrl: string;
}

export async function loadImageBlobMetadata(
  blob: Blob,
  name: string
): Promise<LoadedImageResult> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const dims = await measureImageUrl(objectUrl);
    return {
      blob,
      name,
      width: dims.width,
      height: dims.height,
      objectUrl,
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function measureImageUrl(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 960,
        height: img.naturalHeight || img.height || 640,
      });
    };
    img.onerror = () => {
      reject(new Error('Impossibile decodificare l\'immagine selezionata.'));
    };
    img.src = url;
  });
}

export async function saveSceneToFile(
  scene: SceneData,
  existingHandle: FileSystemFileHandleLike | null,
  forceSaveAs = false
): Promise<{ handle: FileSystemFileHandleLike | null; filename: string; usedNativePicker: boolean }> {
  const jsonContent = serializeScene(scene);
  const filename = suggestedJsonFilename(scene.imageName);
  const win = window as WindowWithFSAA;

  // Reuse existing handle if saving directly (Ctrl+S)
  if (existingHandle && !forceSaveAs) {
    const writable = await existingHandle.createWritable();
    await writable.write(jsonContent);
    await writable.close();
    return { handle: existingHandle, filename: existingHandle.name, usedNativePicker: true };
  }

  // Use native save picker if available (Chrome / Edge on Windows)
  if (typeof win.showSaveFilePicker === 'function') {
    const handle = await win.showSaveFilePicker({
      suggestedName: filename,
      types: [
        {
          description: 'LightMap JSON (.light.json)',
          accept: { 'application/json': ['.json'] },
        },
      ],
    });
    const writable = await handle.createWritable();
    await writable.write(jsonContent);
    await writable.close();
    return { handle, filename: handle.name, usedNativePicker: true };
  }

  // Fallback: standard browser download
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { handle: null, filename, usedNativePicker: false };
}

export async function openSceneFromFile(file: File): Promise<SceneData> {
  const text = await file.text();
  return deserializeScene(text);
}

export function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name);
}

export function isJsonFile(file: File): boolean {
  if (file.type === 'application/json') return true;
  return /\.json$/i.test(file.name);
}
