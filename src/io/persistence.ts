import { deserializeScene, serializeScene } from '../core/serialization';
import type { SceneData } from '../core/types';

export interface PersistedWorkspace {
  scene: SceneData;
  imageBlobs: Array<{ id: string; blob: Blob }>;
  updatedAt: number;
}

export interface WorkspaceStorage {
  save(workspace: PersistedWorkspace): Promise<void>;
  load(): Promise<PersistedWorkspace | null>;
  clear(): Promise<void>;
}

const DB_NAME = 'lightmap-studio-cache';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';
const RECORD_KEY = 'current';

interface StoredRecord {
  sceneJson: string;
  imageBlobs: Array<{ id: string; blob: Blob }>;
  updatedAt: number;
}

/**
 * Browser IndexedDB workspace cache.
 * Stores both structured scene JSON and arbitrary binary image/GIF Blobs without localStorage size limits.
 */
export class IndexedDBWorkspaceStorage implements WorkspaceStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private openDb(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is not available in this environment.'));
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
      });
    }
    return this.dbPromise;
  }

  async save(workspace: PersistedWorkspace): Promise<void> {
    const db = await this.openDb();
    const record: StoredRecord = {
      sceneJson: serializeScene(workspace.scene),
      imageBlobs: workspace.imageBlobs,
      updatedAt: workspace.updatedAt,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
    });
  }

  async load(): Promise<PersistedWorkspace | null> {
    const db = await this.openDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed.'));
    });

    return decodeStoredRecord(raw);
  }

  async clear(): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed.'));
    });
  }
}

/**
 * Pure in-memory implementation of WorkspaceStorage using the exact same serialization pipeline
 * (useful for automated tests and private-mode fallback).
 */
export class MemoryWorkspaceStorage implements WorkspaceStorage {
  private record: StoredRecord | null = null;

  async save(workspace: PersistedWorkspace): Promise<void> {
    this.record = {
      sceneJson: serializeScene(workspace.scene),
      imageBlobs: workspace.imageBlobs.map((item) => ({ id: item.id, blob: item.blob })),
      updatedAt: workspace.updatedAt,
    };
  }

  async load(): Promise<PersistedWorkspace | null> {
    return decodeStoredRecord(this.record);
  }

  async clear(): Promise<void> {
    this.record = null;
  }

  /** Test helper to simulate corrupt cached data */
  _setCorruptRawForTest(raw: unknown): void {
    this.record = raw as StoredRecord;
  }
}

export function decodeStoredRecord(raw: unknown): PersistedWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<StoredRecord>;
  if (typeof rec.sceneJson !== 'string') return null;

  try {
    const scene = deserializeScene(rec.sceneJson);
    const imageBlobs = Array.isArray(rec.imageBlobs)
      ? rec.imageBlobs.filter(
          (entry): entry is { id: string; blob: Blob } =>
            Boolean(entry) &&
            typeof entry.id === 'string' &&
            typeof Blob !== 'undefined' &&
            entry.blob instanceof Blob
        )
      : [];
    return {
      scene,
      imageBlobs,
      updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * Debounced workspace autosaver with immediate flush capability.
 */
export class WorkspaceAutosaver {
  private storage: WorkspaceStorage;
  private delayMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingProvider: (() => PersistedWorkspace) | null = null;

  constructor(storage: WorkspaceStorage, delayMs = 250) {
    this.storage = storage;
    this.delayMs = delayMs;
  }

  schedule(provider: () => PersistedWorkspace): void {
    this.pendingProvider = provider;
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.delayMs);
  }

  async flush(): Promise<boolean> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const provider = this.pendingProvider;
    this.pendingProvider = null;
    if (!provider) return false;
    try {
      await this.storage.save(provider());
      return true;
    } catch {
      return false;
    }
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingProvider = null;
  }
}
