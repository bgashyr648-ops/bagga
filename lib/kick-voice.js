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

const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const UNAVAILABLE_MS = 60 * 1000;
const unavailableUntil = new Map();

function isKickVoiceCommand({ body, text, message, prefix, command }, allowed) {
  // Route by the typed alias when the dispatcher supplies the canonical name instead.
  for (const input of [body, text, message?.conversation, message?.extendedTextMessage?.text,
    message?.imageMessage?.caption, message?.videoMessage?.caption, message?.documentMessage?.caption]) {
    if (typeof input !== 'string') continue;
    const token = input.trim().split(/\s+/, 1)[0];
    if (typeof prefix === 'string' && prefix && token.startsWith(prefix)) {
      return allowed.includes(token.slice(prefix.length).toLowerCase());
    }
    if (/^[^\p{L}\p{N}\s]+[a-z]+$/iu.test(token)) {
      return allowed.includes(token.replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase());
    }
  }
  return typeof command === 'string' && allowed.includes(command.trim().toLowerCase());
}

function takeRecording(urls, eligible) {
  const signature = [...urls].sort().join('\n');
  if (signature !== listSignature) {
    listSignature = signature;
    remaining = [];
    for (const url of unavailableUntil.keys()) if (!urls.includes(url)) unavailableUntil.delete(url);
  }
  let index = remaining.findIndex(eligible);
  if (index < 0) {
    remaining = [...urls];
    for (let i = remaining.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
    }
    index = remaining.findIndex(url => url !== lastUrl && eligible(url));
    if (index < 0) index = remaining.findIndex(eligible);
  }
  return index < 0 ? null : remaining.splice(index, 1)[0];
}

async function fetchMp3(url) {
  const { data } = await axios.get(url, {
    timeout: 3500,
    maxRedirects: 0,
    maxContentLength: MAX_AUDIO_BYTES,
    responseType: 'arraybuffer'
  });
  const audio = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const isMp3 = audio.length > 10 && audio.length <= MAX_AUDIO_BYTES &&
    (audio.toString('ascii', 0, 3) === 'ID3' ||
      (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0 && (audio[1] & 6) !== 0));
  if (!isMp3) throw new Error('Not MP3');
  return audio;
}

async function sendKickVoice(conn, from, mek) {
  let urls;
  try {
    urls = await getRecordings();
  } catch (_) {
    console.error('[kick-voice] Could not load the recording list');
    return;
  }
  const attempted = new Set();
  for (let i = 0; i < Math.min(3, urls.length); i++) {
    const url = takeRecording(urls, u => !attempted.has(u) && (unavailableUntil.get(u) || 0) <= Date.now());
    if (!url) break;
    attempted.add(url);
    let audio;
    try {
      audio = await fetchMp3(url);
    } catch (_) {
      unavailableUntil.set(url, Date.now() + UNAVAILABLE_MS);
      continue;
    }
    try {
      await conn.sendMessage(from, { audio, mimetype: 'audio/mpeg', ptt: false }, { quoted: mek });
      lastUrl = url;
    } catch (_) {
      // Do not retry uploads: the first attempt may already have sent the message.
      console.error('[kick-voice] WhatsApp audio upload failed');
    }
    return;
  }
  console.error('[kick-voice] No recording could be downloaded');
}

module.exports = { isKickVoiceCommand, sendKickVoice };
