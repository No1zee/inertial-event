# NovaStream Torrent Bridge (TCP/UDP -> HTTP Range)

Standalone Node.js + Docker server that connects to standard BitTorrent TCP/UDP/DHT/PEX swarms via `webtorrent` and streams video directly to any browser `<video>` element over HTTP `206 Partial Content` Range requests.

## Endpoints

- `GET /health` — Health check + active torrent count
- `GET /info?magnet=...&season=1&episode=1` — Resolves torrent metadata and selected video file
- `GET /stream?magnet=...&season=1&episode=1&fileIdx=...` — Streams the selected video file with HTTP Range (`206`) and CORS headers

## Run Locally

```bash
cd torrent-bridge
npm install
npm start
# Listening on http://0.0.0.0:8787
```

## Run with Docker

```bash
docker build -t novastream-torrent-bridge ./torrent-bridge
docker run -d --name novastream-bridge -p 8787:8787 novastream-torrent-bridge
```

## Deploy to Fly.io / Railway / Render

Deploy the `torrent-bridge/` directory as a Docker service exposing port `8787`.

Optional environment variables:
- `PORT` (default `8787`)
- `CORS_ORIGIN` (default `*`)
- `BRIDGE_AUTH_TOKEN` (optional shared secret; pass as `?token=...` or `Authorization: Bearer ...`)
- `IDLE_TTL_MS` (default `600000` — 10 minutes before idle torrents & temp files are cleaned up)
- `MAX_ACTIVE_TORRENTS` (default `8`)

## Connect to NovaStream (Vercel)

Set one or both in **Vercel -> Project Settings -> Environment Variables**, then redeploy:

1. **Torrent Bridge (works on every torrent, zero Debrid):**
   - `NEXT_PUBLIC_TORRENT_BRIDGE_URL=https://your-bridge-host.example.com`
2. **Server-Wide Debrid (instant cached CDN playback):**
   - `TORBOX_API_KEY` (free tier), `OFFCLOUD_API_KEY`, `DEBRID_LINK_API_KEY`, `ALLDEBRID_API_KEY`, or `REAL_DEBRID_API_KEY`

You can also enter or override the Bridge URL directly in **Settings -> Streaming & Sources -> Torrent Bridge**.
