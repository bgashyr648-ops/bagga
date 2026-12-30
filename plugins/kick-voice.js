'use strict';

// Draw in random order, exhausting all clips before repeating.
const RECORDINGS = [
  'https://files.catbox.moe/lve3o9.mp3',
  'https://files.catbox.moe/03hshf.mp3',
  'https://files.catbox.moe/l0t6if.mp3',
  'https://files.catbox.moe/i2e7if.mp3',
  'https://files.catbox.moe/qvjmek.mp3',
  'https://files.catbox.moe/bnj1mx.mp3'
];
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
let remaining = [];
let lastUrl;

function isKickVoiceCommand({ body, text, message, prefix, command }, allowed) {
  // Prefer the typed alias: some dispatchers pass a canonical command name.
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

async function encodeVoiceNote(mp3) {
  const { execFile } = require('node:child_process');
  const { mkdtemp, writeFile, rm } = require('node:fs/promises');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { promisify } = require('node:util');
  let ffmpeg;
  try { ffmpeg = require('ffmpeg-static'); } catch (error) {
    if (error?.code !== 'MODULE_NOT_FOUND') throw error;
  }
  const dir = await mkdtemp(join(tmpdir(), 'nobita-ptt-'));
  try {
    const input = join(dir, 'clip.mp3');
    await writeFile(input, mp3, { mode: 0o600 });
    const { stdout } = await promisify(execFile)(ffmpeg || 'ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
      '-f', 'mp3', '-i', input, '-map', '0:a:0', '-vn', '-map_metadata', '-1',
      '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-application', 'voip',
      '-b:a', '24k', '-t', '120', '-f', 'ogg', 'pipe:1'
    ], { encoding: 'buffer', timeout: 8000, maxBuffer: 1024 * 1024 });
    if (!Buffer.isBuffer(stdout) || stdout.length < 47 || stdout.toString('ascii', 0, 4) !== 'OggS' ||
        stdout.toString('ascii', 28, 36) !== 'OpusHead' || stdout[37] !== 1) {
      throw new Error('Invalid mono Ogg Opus');
    }
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function logFailure(stage, error) {
  const status = error?.response?.status;
  const code = error?.code;
  const reason = Number.isInteger(status) && status >= 100 && status <= 599 ? ` HTTP ${status}` :
    ['ENOENT', 'MODULE_NOT_FOUND', 'ETIMEDOUT', 'ECONNABORTED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN'].includes(code) ? ` ${code}` : '';
  console.error(`[kick-voice] ${stage} failed${reason}`);
}

async function sendKickVoice(conn, from, mek) {
  // Reserve a random clip before awaiting, so concurrent calls do not repeat.
  if (!remaining.length) {
    remaining = [...RECORDINGS];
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
  let stage = 'download';
  try {
    const axios = require('axios');
    const { data } = await axios.get(url, {
      timeout: 5000,
      maxRedirects: 0,
      maxContentLength: MAX_AUDIO_BYTES,
      responseType: 'arraybuffer'
    });
    const mp3 = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const isMp3 = mp3.length > 10 && mp3.length <= MAX_AUDIO_BYTES &&
      (mp3.toString('ascii', 0, 3) === 'ID3' ||
        (mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0 && (mp3[1] & 6) !== 0));
    if (!isMp3) throw new Error('Invalid MP3');
    stage = 'conversion';
    const opus = await encodeVoiceNote(mp3);
    stage = 'upload';
    let timer;
    try {
      const sent = await Promise.race([
        conn.sendMessage(from, { audio: opus, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: mek }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error('Voice send timed out');
            error.code = 'ETIMEDOUT';
            reject(error);
          }, 15000);
        })
      ]);
      if (!sent?.key?.id) throw new Error('Voice message key unavailable');
      return true;
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    logFailure(stage, error);
    return false;
  }
}

module.exports = { isKickVoiceCommand, sendKickVoice };
