/** Guarda o vídeo/imagem escolhido no aparelho (IndexedDB do navegador). Nada é enviado para servidor nenhum. */
export interface LocalMedia {
  blob: Blob;
  name: string;
  type: string;
}

const DB = 'startlive-media';
const STORE = 'files';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalMedia(file: File): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ blob: file, name: file.name, type: file.type } satisfies LocalMedia, 'current');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadLocalMedia(): Promise<LocalMedia | null> {
  try {
    const db = await open();
    const res = await new Promise<LocalMedia | null>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get('current');
      req.onsuccess = () => resolve((req.result as LocalMedia | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export const MEDIA_ACCEPT = 'video/*,image/*,.mp4,.m4v,.mov,.webm,.mkv,.ogv,.gif';
