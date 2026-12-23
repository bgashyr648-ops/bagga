'use strict';

// One account, one explicitly chosen channel, and only from that account's self-chat.
const { cmd, commands } = require('../command');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const MAX_MEDIA = 32 * 1024 * 1024;
const MAX_TEXT = 4000;
const REPLAY_WINDOW = 15 * 60 * 1000;
const seen = new Map();
let inFlight = 0;

function normalAddress(value) {
    if (typeof value !== 'string') return '';
    const match = value.match(/^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/);
    return match ? `${match[1]}@${match[2]}` : '';
}
function isSelfChat(conn, key) {
    if (key?.fromMe !== true || typeof key.id !== 'string' || !key.id) return false;
    const chat = normalAddress(key.remoteJid);
    if (!chat) return false;
    return [conn?.user?.id, conn?.user?.lid].map(normalAddress).filter(Boolean).includes(chat);
}
function parseTarget(raw) {
    if (/^\d{12,25}@newsletter$/.test(raw)) return { type: 'jid', key: raw };
    if (typeof raw !== 'string' || !/^https:\/\//i.test(raw)) return null;
    try {
        const url = new URL(raw);
        if (!['whatsapp.com', 'www.whatsapp.com'].includes(url.hostname.toLowerCase()) ||
            url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
        const match = url.pathname.match(/^\/channel\/([a-z\d_-]{8,64})(?:\/\d+)?\/?$/i);
        return match ? { type: 'invite', key: match[1] } : null;
    } catch { return null; }
}
async function freshMetadata(conn, type, key) {
    // HT50 replaces newsletterMetadata with a shared cache; only use its original bound method.
    const fn = conn?._origNewsletterMetadata;
    if (typeof fn !== 'function') throw new Error('UNAVAILABLE');
    let timer;
    try {
        return await Promise.race([
            Promise.resolve().then(() => fn(type, key)),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('TIMEOUT')), 10000); }),
        ]);
    } finally { clearTimeout(timer); }
}
function getMedia(mek) {
    const direct = mek?.message || {};
    let value = direct.extendedTextMessage?.contextInfo?.quotedMessage;
    const isQuoted = Boolean(value);
    if (!value) value = direct;
    for (let i = 0; i < 3 && value?.ephemeralMessage?.message; i++) value = value.ephemeralMessage.message;
    // Do not unwrap or repost view-once media.
    if (value?.viewOnceMessage || value?.viewOnceMessageV2 || value?.viewOnceMessageV2Extension) return { error: 'View-once media supported nahi hai.' };
    for (const [field, type] of [['videoMessage', 'video'], ['audioMessage', 'audio'], ['imageMessage', 'image']]) {
        if (value?.[field]) return { media: value[field], type };
    }
    return isQuoted ? { error: 'Sirf image, video ya audio ko reply karo.' } : null;
}
async function boundedMedia(media, type) {
    const declared = Number(media.fileLength || 0);
    if (!Number.isFinite(declared) || declared < 0 || declared > MAX_MEDIA) throw new Error('TOO_LARGE');
    const stream = await downloadContentFromMessage(media, type);
    const chunks = [];
    let total = 0;
    try {
        for await (const chunk of stream) {
            total += chunk.length;
            if (total > MAX_MEDIA) throw new Error('TOO_LARGE');
            chunks.push(chunk);
        }
    } finally {
        if (typeof stream.destroy === 'function') stream.destroy();
    }
    if (!total) throw new Error('EMPTY');
    return Buffer.concat(chunks, total);
}
function claim(key) {
    const now = Date.now();
    for (const [id, time] of seen) if (now - time > REPLAY_WINDOW) seen.delete(id);
    if (seen.has(key)) return false;
    seen.set(key, now);
    // Cap only expired items above; refuse additional commands rather than permit replay under pressure.
    if (seen.size > 2000) { seen.delete(key); return false; }
    return true;
}

cmd({ pattern: 'chpost', desc: 'Post to your own WhatsApp channel', category: 'owner',
    use: '.chpost <channel-link-or-jid> <text | --commands> (or reply to media)', filename: __filename },
async (conn, mek, _m, { from, args = [], reply, userConfig = {} }) => {
    if (!isSelfChat(conn, mek?.key) || from !== mek.key.remoteJid) return;
    const [targetInput, ...rest] = args;
    const target = parseTarget(targetInput);
    if (!target) return reply('Usage: .chpost <channel-link-or-jid> <text> | reply to image/video/audio with .chpost <channel-link-or-jid> [caption]');
    let text = rest.join(' ').trim();
    const found = getMedia(mek);
    if (found?.error) return reply(found.error);
    if (!found && text === '--commands') {
        const names = [...new Set(commands.map(c => c?.pattern).filter(x => typeof x === 'string' && /^[a-z0-9_-]{1,32}$/i.test(x)))].sort();
        const prefix = typeof userConfig.PREFIX === 'string' && userConfig.PREFIX.length <= 3 ? userConfig.PREFIX : '.';
        text = names.length ? `Bot commands:\n${names.map(n => `${prefix}${n}`).join('  ')}` : '';
    }
    if (!found && !text) return reply('Text do ya image/video/audio ko reply karo.');
    if (text.length > MAX_TEXT) return reply(`Text/caption ${MAX_TEXT} characters se zyada hai.`);
    if (found?.type === 'audio' && text) return reply('Audio ke saath caption supported nahi; sirf channel link do.');
    const once = `${normalAddress(conn.user.id) || normalAddress(conn.user.lid)}:${mek.key.id}`;
    if (!claim(once)) return reply('Ye command pehle process ho chuki hai; duplicate post nahi bheji.');
    if (inFlight >= 2) return reply('Channel posting busy hai; naya command baad mein bhejo.');
    inFlight++;
    try {
        let meta = await freshMetadata(conn, target.type, target.key);
        const jid = meta?.id;
        if (typeof jid !== 'string' || !/^\d{12,25}@newsletter$/.test(jid) || (target.type === 'jid' && jid !== target.key)) {
            return reply('Channel resolve nahi hua; koi post nahi bheji.');
        }
        // Lookup again by the resolved JID on the same socket, without the shared channel cache.
        meta = await freshMetadata(conn, 'jid', jid);
        if (meta?.id !== jid || !['OWNER', 'ADMIN'].includes(meta?.viewer_metadata?.role)) {
            return reply('Channel owner/admin permission verify nahi hui; koi post nahi bheji.');
        }
        let payload;
        if (!found) payload = { text };
        else {
            const kind = String(found.media.mimetype || '').toLowerCase();
            if (found.type === 'video' && kind !== 'video/mp4') return reply('Sirf MP4 video supported hai.');
            if (found.type === 'image' && !['image/jpeg', 'image/png'].includes(kind)) return reply('Sirf JPEG ya PNG image supported hai.');
            const buffer = await boundedMedia(found.media, found.type);
            if (found.type === 'video') payload = { video: buffer, mimetype: kind, ...(text ? { caption: text } : {}) };
            else if (found.type === 'image') payload = { image: buffer, mimetype: kind, ...(text ? { caption: text } : {}) };
            else {
                const mime = typeof found.media.mimetype === 'string' && /^audio\/(mpeg|mp4|ogg|aac|wav)(?:;.*)?$/i.test(found.media.mimetype) ? found.media.mimetype : null;
                if (!mime) return reply('Audio format support verify nahi hua.');
                payload = { audio: buffer, mimetype: mime, ptt: found.media.ptt === true };
            }
        }
        // Downloading may take time; re-check the role immediately before publishing.
        meta = await freshMetadata(conn, 'jid', jid);
        if (meta?.id !== jid || !['OWNER', 'ADMIN'].includes(meta?.viewer_metadata?.role)) {
            return reply('Channel owner/admin permission verify nahi hui; koi post nahi bheji.');
        }
        await conn.sendMessage(jid, payload);
        return reply('Post request bhej di. Channel par delivery khud verify kar lena.');
    } catch (error) {
        // Do not repeat uncertain sends: a retry could publish a duplicate.
        if (error?.message === 'TOO_LARGE') return reply('Media 32 MB se bada hai; post nahi bheji.');
        if (error?.message === 'UNAVAILABLE') return reply('Channel metadata API available nahi; post nahi bheji.');
        return reply('Post complete nahi ho saki ya result confirm nahi hua. Channel check karo; automatic retry nahi hoga.');
    } finally {
        inFlight--;
    }
});
