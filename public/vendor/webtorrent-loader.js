import WebTorrent from './webtorrent.min.js';

window.__NOVASTREAM_WEBTORRENT__ = WebTorrent;
window.dispatchEvent(new Event('novastream:webtorrent-ready'));
