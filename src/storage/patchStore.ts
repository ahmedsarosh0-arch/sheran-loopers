import { PatchRecord, PatchSummary } from '../types/looper';

const DB_NAME = 'rc50_patch_memory_v1';
const STORE_NAME = 'patches';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'slot' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listPatchSummaries(): Promise<PatchSummary[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result || []) as PatchRecord[];
        const summaries: PatchSummary[] = records
          .map((r) => ({
            slot: r.slot,
            name: r.name,
            bpm: r.bpm,
            mode: r.mode,
            rhythmPatternId: r.rhythmPatternId,
            hasAudio: r.hasAudio,
            totalDurationSec: r.totalDurationSec,
            updatedAt: r.updatedAt,
            phraseCount: r.phrases.filter((p) => p.wavBuffer !== null).length,
          }))
          .sort((a, b) => a.slot - b.slot);
        resolve(summaries);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function savePatchRecord(patch: PatchRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(patch);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadPatchRecord(slot: number): Promise<PatchRecord | null> {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(slot);
    req.onsuccess = () => resolve((req.result as PatchRecord) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deletePatchRecord(slot: number): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Encode stereo Float32 arrays into standard 16-bit PCM WAV
export function encodeStereoWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): ArrayBuffer {
  const numSamples = Math.min(left.length, right.length);
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }
  return buffer;
}

export function decodeStereoWav(buffer: ArrayBuffer): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
} | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  const numChannels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  if (bitsPerSample !== 16 || (numChannels !== 1 && numChannels !== 2)) return null;

  const dataOffset = 44;
  const dataBytes = buffer.byteLength - dataOffset;
  const frameSize = numChannels * 2;
  const frames = Math.floor(dataBytes / frameSize);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);

  let offset = dataOffset;
  for (let i = 0; i < frames; i++) {
    const sL = view.getInt16(offset, true) / 32768;
    left[i] = sL;
    right[i] = numChannels === 2 ? view.getInt16(offset + 2, true) / 32768 : sL;
    offset += frameSize;
  }
  return { left, right, sampleRate };
}

export function formatSlot(slot: number): string {
  return String(Math.max(1, Math.min(99, slot))).padStart(2, '0');
}
