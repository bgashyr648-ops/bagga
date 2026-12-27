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

const DIRECTORY_TTL_MS = 30000;
let cachedDirectory;
let directoryRequest;

async function fetchDirectory() {
    const { data } = await axios.get(SERVERS_URL, { timeout: DIRECTORY_TIMEOUT_MS, maxRedirects: 0 });
    const servers = Array.isArray(data) ? data : data?.servers;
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
    return [...endpoints];
}

function getDirectory() {
    if (cachedDirectory && cachedDirectory.until > Date.now()) return cachedDirectory.endpoints;
    if (!directoryRequest) {
        directoryRequest = fetchDirectory().then(endpoints => {
            if (endpoints.length) cachedDirectory = { endpoints, until: Date.now() + DIRECTORY_TTL_MS };
            return endpoints;
        }).finally(() => { directoryRequest = undefined; });
    }
    return directoryRequest;
}

async function requestCode(number) {
    let endpoints;
    try {
        endpoints = await getDirectory();
    } catch {
        return { error: 'Pairing server list is unavailable. Please try again shortly.' };
    }
    if (!endpoints.length) return { error: 'No pairing servers are available.' };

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
            if (error?.response?.status === 409 && error.response?.data?.status === 'pairing_pending') {
                return { hold: true, error: 'A pairing request is already pending. Finish it on your phone or wait before retrying.' };
            }
        }
        return {
            hold: true,
            error: 'Could not confirm a pairing code. Wait two minutes before retrying; a server may still be processing it.'
        };
    }
    return { error: 'Pairing servers are busy. Please try again shortly.' };
}

async function handlePairing(conn, mek, m, { from, args, sender, senderNumber, command }) {
    const key = mek?.key || m?.key;
    const reply = (text) => mek?.key
        ? conn.sendMessage(from, { text }, { quoted: mek })
        : conn.sendMessage(from, { text });
    const react = async (emoji) => {
        if (!key) return;
        try { await conn.sendMessage(from, { react: { text: emoji, key } }); } catch {}
    };

    let number = args?.[0] ?? senderNumber;
    if (args?.[0] == null && sender?.includes('@lid')) {
        const rawLid = sender.split('@')[0].split(':')[0];
        if (String(number ?? '').replace(/\D/g, '') === rawLid) number = '';
        try {
            const resolved = await lidToPhone(conn, sender);
            if (resolved && String(resolved).replace(/\D/g, '') !== rawLid) number = resolved;
        } catch {}
    }
    number = String(number ?? '').replace(/\D/g, '');
    if (number.length < 10 || number.length > 15) {
        void react('❌');
        return reply(`❌ Enter a valid number with country code. Usage: .${command === 'pair2' ? 'pair2' : 'pair'} <number>`);
    }

    const now = Date.now();
    for (const [target, entry] of pending) if (entry.until <= now) pending.delete(target);
    if (pending.has(number)) return reply('A pairing request was already started. Finish it on your phone or wait two minutes before trying again.');
    if (pending.size >= MAX_TRACKED_NUMBERS) return reply('Pairing is busy. Please try again shortly.');

    const entry = { until: Infinity };
    pending.set(number, entry);
    try {
        const progress = react('⏳');
        const result = await requestCode(number);
        if (result.hold) entry.until = Date.now() + LINK_WINDOW_MS;
        if (result.alreadyConnected) return await reply('ℹ️ This number is already connected. No new pairing code is needed.');
        if (!result.code) {
            void progress.then(() => react('❌'));
            return await reply(`❌ ${result.error}`);
        }
        const sent = await reply(`*Nobita-MD Pairing Code*\n\n${result.code}`);
        if (sent != null) void progress.then(() => react('✅'));
    } finally {
        if (entry.until === Infinity && pending.get(number) === entry) pending.delete(number);
    }
}

const options = { desc: 'Get a pairing code for the bot', category: 'owner', filename: __filename };
cmd({ ...options, pattern: 'pair', alias: ['getpair'], use: '.pair <number>' }, handlePairing);
cmd({ ...options, pattern: 'pair2', alias: ['getpair2', 'clonebot'], use: '.pair2 <number>' }, handlePairing);
