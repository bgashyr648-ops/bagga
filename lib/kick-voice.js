'use strict';

const axios = require('axios');
const SOURCE = 'https://raw.githubusercontent.com/bgashyr648-ops/Nobita-MD/main/bagga.js';
const CACHE_MS = 60 * 1000;
let cached = [];
let cachedAt = 0;
let lastUrl = '';
let remaining = [];
let listSignature = '';
let pending = null;

async function getRecordings() {
  if (cached.length && Date.now() - cachedAt < CACHE_MS) return cached;
  if (!pending) {
    pending = (async () => {
      const response = await axios.get(SOURCE, {
        timeout: 5000,
        maxRedirects: 0,
        maxContentLength: 128 * 1024,
        responseType: 'text',
        transformResponse: [data => data]
      });
      if (typeof response.data !== 'string') throw new Error('Invalid recording list');
      const array = /\b(?:const|let|var)\s+audioRecordings\s*=\s*\[([\s\S]*?)\]\s*;/.exec(response.data);
      if (!array) throw new Error('Recording list unavailable');
      const urls = [...array[1].matchAll(/["'](https:\/\/files\.catbox\.moe\/[A-Za-z0-9_-]+\.mp3)["']/g)].map(match => match[1]);
      const unique = [...new Set(urls)];
      if (!unique.length) throw new Error('No supported recordings');
      cached = unique;
      cachedAt = Date.now();
      return cached;
    })().finally(() => { pending = null; });
  }
  return pending;
}

async function sendKickVoice(conn, from, mek) {
  try {
    const urls = await getRecordings();
    const signature = [...urls].sort().join('\n');
    if (signature !== listSignature) { listSignature = signature; remaining = []; }
    if (!remaining.length) {
      remaining = [...urls];
      for (let i = remaining.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
      }
      if (remaining.length > 1 && remaining[remaining.length - 1] === lastUrl) {
        [remaining[0], remaining[remaining.length - 1]] = [remaining[remaining.length - 1], remaining[0]];
      }
    }
    const url = remaining.pop();
    lastUrl = url;
    await conn.sendMessage(from, { audio: { url }, mimetype: 'audio/mpeg', ptt: false }, { quoted: mek });
  } catch (_) {
    // Voice is optional: an unavailable source must not change the kick result.
    console.error('Kick voice unavailable');
  }
}

module.exports = { sendKickVoice };
