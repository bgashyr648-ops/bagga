const { cmd } = require('../command');
const axios = require('axios');
const { lidToPhone } = require('../lib/functions');

const SERVERS_URL = 'https://husnainxmd.vercel.app/api/servers';
const DIRECTORY_TIMEOUT_MS = 10000;
const PAIRING_TIMEOUT_MS = 35000;
const MAX_ATTEMPTS = 3;
const LINK_WINDOW_MS = 120000;
const MAX_TRACKED_NUMBERS = 512;
const pending = new Map();

function phoneNumber(value) {
    const label = String(value ?? '').trim();
    if (!/^\+?[0-9 ()-]+$/.test(label)) return '';
    const digits = label.replace(/\D/g, '');
    return /^[1-9]\d{9,14}$/.test(digits) ? digits : '';
}

async function accountPhone(conn, sender) {
    const parts = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/.exec(sender || '');
    if (!parts) return '';
    if (parts[2] === 's.whatsapp.net') return phoneNumber(parts[1]);
    try {
        const resolved = String(await lidToPhone(conn, sender) || '');
        const number = phoneNumber(resolved.replace(/@s\.whatsapp\.net$/, ''));
        // HT50's helper returns the raw LID when it cannot resolve the PN.
        return number !== parts[1] ? number : '';
    } catch {
        return '';
    }
}

async function requestCode(number) {
    let servers;
    try {
        const { data } = await axios.get(SERVERS_URL, { timeout: DIRECTORY_TIMEOUT_MS, maxRedirects: 0 });
        servers = Array.isArray(data) ? data : data?.servers;
    } catch {
        return { error: 'Pairing server list is unavailable. Please try again shortly.' };
    }

    const endpoints = new Set();
    for (const server of Array.isArray(servers) ? servers : []) {
        if (typeof server?.url !== 'string') continue;
        try {
            const url = new URL(server.url.trim());
            if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) continue;
            endpoints.add(`${url.href.replace(/\/+$/, '')}/code`);
        } catch {
            // Ignore invalid entries from the server directory.
        }
    }
    if (!endpoints.size) return { error: 'No pairing servers are available.' };

    const shuffled = [...endpoints];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    for (const endpoint of shuffled.slice(0, MAX_ATTEMPTS)) {
        try {
            const { data } = await axios.get(endpoint, {
                params: { number }, timeout: PAIRING_TIMEOUT_MS, maxRedirects: 0
            });
            if (data?.status === 'already_connected') return { alreadyConnected: true };
            const code = typeof data?.code === 'string' ? data.code.trim() : '';
            if (/^[A-Z0-9]{8}$/i.test(code)) return { code, hold: true };
        } catch (error) {
            // HT50 rejects capacity before making a socket. Other failures can
            // occur after the socket has been started, so do not retry them.
            if (error?.response?.status === 429) continue;
        }
        return {
            hold: true,
            error: 'Could not confirm a pairing code. Wait two minutes before retrying; a server may still be processing it.'
        };
    }
    return { error: 'Pairing servers are busy. Please try again shortly.' };
}

async function handlePairing(conn, mek, m, { from, args, sender, command }) {
    if (typeof from !== 'string' || !/@(?:g\.us|s\.whatsapp\.net|lid)$/.test(from)) return;
    const privateJid = typeof sender === 'string' ? sender.replace(/:\d+(?=@)/, '') : '';
    const needsNotice = from !== privateJid;
    const reply = (text) => conn.sendMessage(from, { text });
    const number = await accountPhone(conn, sender);
    const usage = command === 'pair2' ? '.pair2' : '.pair';

    if (!number) return reply('Could not verify your WhatsApp number. Try again from a private chat with the bot.');
    if (args?.length && phoneNumber(args.join(' ')) !== number) {
        return reply(`Use ${usage} with no number, or enter only your own number with country code.`);
    }

    const now = Date.now();
    for (const [target, entry] of pending) if (entry.until <= now) pending.delete(target);
    if (pending.has(number)) return reply('A pairing request was already started. Finish it on your phone or wait two minutes before trying again.');
    if (pending.size >= MAX_TRACKED_NUMBERS) return reply('Pairing is busy. Please try again shortly.');

    const entry = { until: Infinity };
    pending.set(number, entry);
    try {
        const result = await requestCode(number);
        if (result.hold) entry.until = Date.now() + LINK_WINDOW_MS;
        if (result.alreadyConnected) return await reply('This number is already connected to the pairing server.');
        if (!result.code) return await reply(`❌ ${result.error}`);

        const text = `*Nobita-MD Pairing Code*\n\n${result.code}\n\nUse this code in WhatsApp Linked Devices. The session is not connected until WhatsApp confirms the link.`;
        try {
            const sent = await conn.sendMessage(privateJid, { text });
            if (sent == null) throw new Error('Missing send confirmation');
        } catch {
            // Never include credentials or provider errors in a group or log.
            if (needsNotice) return await reply('I could not DM you the code. Wait two minutes, then retry in a private chat with the bot.');
            return;
        }
        if (needsNotice) return await reply('Pairing code sent to your private chat. Complete the link on your phone.');
    } finally {
        if (entry.until === Infinity && pending.get(number) === entry) pending.delete(number);
    }
}

const options = { desc: 'Get a pairing code for the bot', category: 'owner', filename: __filename };
cmd({ ...options, pattern: 'pair', alias: ['getpair'], use: '.pair <number>' }, handlePairing);
cmd({ ...options, pattern: 'pair2', alias: ['getpair2', 'clonebot'], use: '.pair2 <number>' }, handlePairing);
