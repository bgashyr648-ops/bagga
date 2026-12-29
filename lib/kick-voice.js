'use strict';

// Ordered exactly as supplied. State intentionally resets when the bot restarts.
const RECORDINGS = [
  'https://files.catbox.moe/lve3o9.mp3',
  'https://files.catbox.moe/03hshf.mp3',
  'https://files.catbox.moe/l0t6if.mp3',
  'https://files.catbox.moe/i2e7if.mp3',
  'https://files.catbox.moe/qvjmek.mp3',
  'https://files.catbox.moe/bnj1mx.mp3'
];
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
let nextRecording = 0;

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

async function sendKickVoice(conn, from, mek) {
  // Reserve the next slot before awaiting so simultaneous commands cannot reuse it.
  const url = RECORDINGS[nextRecording];
  nextRecording = (nextRecording + 1) % RECORDINGS.length;
  try {
    // Both dependencies are already used by BAGGA's existing audio commands.
    // Load lazily: missing audio dependencies must not prevent kick registration.
    const axios = require('axios');
    const { toPTT } = require('./converter');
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
    const opus = await toPTT(mp3, 'mp3');
    if (!Buffer.isBuffer(opus) || opus.length < 32 || opus.toString('ascii', 0, 4) !== 'OggS' || !opus.includes(Buffer.from('OpusHead'))) {
      throw new Error('Invalid Ogg Opus');
    }
    await conn.sendMessage(from, { audio: opus, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: mek });
  } catch (_) {
    // The original reply and kick result must remain unchanged if audio fails.
    console.error('[kick-voice] PTT unavailable; check audio access and converter');
  }
}

module.exports = { isKickVoiceCommand, sendKickVoice };
