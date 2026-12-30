const CACHE_NAME = 'novastream-v2';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/globals.css',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
];

const PORT_TIMEOUT_DURATION = 5000;
let cancellable = false;

function handleWebTorrentFetch(event) {
  const { url } = event.request;
  const scope = self.registration.scope;
  if (!url.includes(scope + 'webtorrent/')) return null;
  if (url.includes(scope + 'webtorrent/keepalive/')) return new Response();
  if (url.includes(scope + 'webtorrent/cancel/')) {
    return new Response(
      new ReadableStream({
        cancel() {
          cancellable = true;
        },
      })
    );
  }
  return serveWebTorrentStream(event);
}

async function serveWebTorrentStream({ request }) {
  const { url, method, headers, destination } = request;
  const clientList = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });

  if (clientList.length === 0) {
    return new Response('No active WebTorrent client', { status: 503 });
  }

  const [data, port] = await new Promise((resolve) => {
    for (const client of clientList) {
      const messageChannel = new MessageChannel();
      const { port1, port2 } = messageChannel;
      port1.onmessage = ({ data: reply }) => {
        resolve([reply, port1]);
      };
      client.postMessage(
        {
          url,
          method,
          headers: Object.fromEntries(headers.entries()),
          scope: self.registration.scope,
          destination,
          type: 'webtorrent',
        },
        [port2]
      );
    }
  });

  let timeOut = null;
  const cleanup = () => {
    port.postMessage(false); // send a cancel request
    clearTimeout(timeOut);
    port.onmessage = null;
  };

  if (data.body !== 'STREAM') {
    cleanup();
    return new Response(data.body, data);
  }

  return new Response(
    new ReadableStream({
      pull(controller) {
        return new Promise((resolve) => {
          port.onmessage = ({ data: chunk }) => {
            if (chunk) {
              controller.enqueue(chunk);
            } else {
              cleanup();
              controller.close();
            }
            resolve();
          };
          if (!cancellable) {
            clearTimeout(timeOut);
            if (destination !== 'document') {
              timeOut = setTimeout(() => {
                cleanup();
                resolve();
              }, PORT_TIMEOUT_DURATION);
            }
          }
          port.postMessage(true);
        });
      },
      cancel() {
        cleanup();
      },
    }),
    data
  );
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch((err) => {
        console.warn('SW: Failed to cache some assets (likely dev mode):', err);
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cacheName) => {
            if (cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
          })
        );
      }),
    ])
  );
});

self.addEventListener('fetch', (event) => {
  const webtorrentResponse = handleWebTorrentFetch(event);
  if (webtorrentResponse) {
    event.respondWith(webtorrentResponse);
    return;
  }

  const req = event.request;
  if (req.method !== 'GET') return;

  let reqUrl;
  try {
    reqUrl = new URL(req.url);
  } catch {
    return;
  }

  if (reqUrl.origin !== self.location.origin) return;
  if (reqUrl.pathname.startsWith('/api/')) return;

  event.respondWith(
    caches.match(req).then((response) => {
      return response || fetch(req);
    })
  );
});
