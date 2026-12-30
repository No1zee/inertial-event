const CACHE_NAME = 'novastream-v3';
const PORT_TIMEOUT_DURATION = 25000;
const HANDSHAKE_TIMEOUT_DURATION = 10000;
let cancellable = false;

function handleWebTorrentFetch(event) {
  const { url } = event.request;
  const scope = self.registration.scope;
  if (!url.includes(scope + 'webtorrent/')) return null;
  if (url.includes(scope + 'webtorrent/keepalive/')) {
    return new Response('ok', {
      status: 200,
      headers: {
        'X-NovaStream-SW': '1',
        'Cache-Control': 'no-store',
      },
    });
  }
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

async function serveWebTorrentStream(event) {
  const { request } = event;
  const { url, method, headers, destination } = request;

  let targets = [];
  if (event.clientId) {
    const requestingClient = await self.clients.get(event.clientId);
    if (requestingClient) {
      targets = [requestingClient];
    }
  }
  if (targets.length === 0) {
    targets = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
  }

  if (targets.length === 0) {
    return new Response('No active WebTorrent client', { status: 503 });
  }

  let replyResult;
  try {
    replyResult = await new Promise((resolve, reject) => {
      let settled = false;
      const handshakeTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('WebTorrent client did not respond'));
      }, HANDSHAKE_TIMEOUT_DURATION);

      for (const client of targets) {
        const messageChannel = new MessageChannel();
        const { port1, port2 } = messageChannel;
        port1.onmessage = ({ data: reply }) => {
          if (settled) {
            try {
              port1.postMessage(false);
            } catch {
              // ignore
            }
            return;
          }
          settled = true;
          clearTimeout(handshakeTimer);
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
  } catch {
    return new Response('WebTorrent client did not respond', { status: 504 });
  }

  const [data, port] = replyResult;

  let timeOut = null;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timeOut);
    try {
      port.postMessage(false); // send a cancel request
    } catch {
      // ignore closed port
    }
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
            clearTimeout(timeOut);
            if (chunk) {
              controller.enqueue(chunk);
            } else {
              cleanup();
              try {
                controller.close();
              } catch {
                // ignore already closed stream
              }
            }
            resolve();
          };
          if (!cancellable) {
            clearTimeout(timeOut);
            if (destination !== 'document') {
              timeOut = setTimeout(() => {
                cleanup();
                try {
                  controller.error(new Error('WebTorrent chunk timeout'));
                } catch {
                  // ignore
                }
                resolve();
              }, PORT_TIMEOUT_DURATION);
            }
          }
          try {
            port.postMessage(true);
          } catch {
            cleanup();
            try {
              controller.error(new Error('WebTorrent port closed'));
            } catch {
              // ignore
            }
            resolve();
          }
        });
      },
      cancel() {
        cleanup();
      },
    }),
    data
  );
}

self.addEventListener('install', () => {
  self.skipWaiting();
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
  }
});
