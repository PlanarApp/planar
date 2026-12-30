// PLNRAPP-934: Web Share Target. Loaded into workbox via importScripts. «Поделиться» → Planar sends
// POST /capture/share (multipart: title, text, url, files — manifest share_target in vite.config.ts); the capture
// goes to the IndexedDB queue (the same as apps/web/src/capture/queue.ts) and the app opens /capture?shared=<id>.
// Workbox routes only GET, so this POST is ours alone.
const CAPTURE_DB = 'planar-capture';

function captureDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(CAPTURE_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('captures', { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** title, text and url without repeats: apps often put the link into text as well */
function shareText(parts) {
  const out = [];
  for (const p of parts) {
    const s = typeof p === 'string' ? p.trim() : '';
    if (s && !out.some((x) => x.includes(s))) out.push(s);
  }
  return out.join('\n');
}

async function saveShare(request) {
  const fd = await request.formData();
  const files = fd
    .getAll('files')
    .filter((f) => typeof f !== 'string' && f.size > 0)
    .map((f) => ({ name: f.name || 'file', type: f.type || 'application/octet-stream', blob: f }));
  const capture = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    text: shareText([fd.get('title'), fd.get('text'), fd.get('url')]),
    files,
    source: 'share',
  };
  const db = await captureDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('captures', 'readwrite');
      tx.objectStore('captures').put(capture);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  return capture.id;
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (
    e.request.method !== 'POST' ||
    url.origin !== self.location.origin ||
    url.pathname !== '/capture/share'
  )
    return;
  const to = (q) =>
    Response.redirect(new URL('/capture?shared=' + q, self.location.origin).href, 303);
  e.respondWith(
    saveShare(e.request).then(to, (err) => {
      console.warn('capture: не удалось сохранить', err);
      return to('failed');
    }),
  );
});
