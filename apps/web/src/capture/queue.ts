// PLNRAPP-934: the queue of phone captures — IndexedDB `planar-capture`, store `captures`. The service worker
// (public/capture-sw.js) writes what came from «Поделиться», the capture screen — what was saved offline;
// a capture leaves the queue only once its tasks are created.

export interface CaptureFile {
  name: string;
  type: string;
  blob: Blob;
  /** the audio is already transcribed into `text` */
  transcribed?: boolean;
}

export interface Capture {
  id: string;
  createdAt: number;
  text: string;
  files: CaptureFile[];
  projectId?: string;
  source: 'share' | 'screen';
}

// the same names in public/capture-sw.js
export const CAPTURE_DB = 'planar-capture';
const STORE = 'captures';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(CAPTURE_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('indexedDB'));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  op: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB'));
    });
  } finally {
    db.close();
  }
}

export const putCapture = (c: Capture) => run('readwrite', (s) => s.put(c)).then(() => undefined);
export const getCapture = (id: string) =>
  run<Capture | undefined>('readonly', (s) => s.get(id) as IDBRequest<Capture | undefined>);
export const deleteCapture = (id: string) =>
  run('readwrite', (s) => s.delete(id)).then(() => undefined);
/** oldest first */
export const listCaptures = async () =>
  (await run<Capture[]>('readonly', (s) => s.getAll() as IDBRequest<Capture[]>)).sort(
    (a, b) => a.createdAt - b.createdAt,
  );
