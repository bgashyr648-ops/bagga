const { cmd } = require('../command');
const axios = require('axios');
const { lidToPhone } = require('../lib/functions');

const SERVERS_URL = 'https://husnainxmd.vercel.app/api/servers';
const DIRECTORY_TIMEOUT_MS = 10000;
// HT50 waits up to 25 seconds for the code, plus socket setup time.
const PAIRING_TIMEOUT_MS = 35000;
const MAX_ATTEMPTS = 3;

async function requestCode(phoneNumber) {
    let servers;
    try {
        const { data } = await axios.get(SERVERS_URL, { timeout: DIRECTORY_TIMEOUT_MS });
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

    let timedOut = false;
    let atCapacity = false;
    for (const endpoint of shuffled.slice(0, MAX_ATTEMPTS)) {
        try {
            const { data } = await axios.get(endpoint, {
                params: { number: phoneNumber },
                timeout: PAIRING_TIMEOUT_MS
            });
            if (data?.status === 'already_connected') return { alreadyConnected: true };
            if (typeof data?.code === 'string' && data.code.trim()) return { code: data.code.trim() };
        } catch (error) {
            if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') timedOut = true;
            if (error?.response?.status === 429) atCapacity = true;
        }
    }
    if (timedOut) return { error: 'Pairing timed out. Please wait a moment before trying again.' };
    if (atCapacity) return { error: 'Pairing servers are busy. Please try again shortly.' };
    return { error: 'No pairing server returned a code. Please try again later.' };
}

async function resolveGroupSenderNumber(conn, sender) {
    const direct = /^(\d{10,15})(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/.exec(sender || '');
    if (direct) return direct[1];

    const lid = /^(\d+)(?::\d+)?@lid$/.exec(sender || '');
    if (!lid) return '';
    try {
        const mapped = await lidToPhone(conn, sender);
        const phone = /^(\d{10,15})(?::\d+)?(?:@s\.whatsapp\.net|@c\.us)?$/.exec(mapped || '');
        // HT50's helper can return the LID itself when mapping is unavailable.
        return phone && phone[1] !== lid[1] ? phone[1] : '';
    } catch {
        return '';
    }
}

async function handleGroupPairing(conn, from, sender, argument, react) {
    let groupNotice;
    try {
        const ownNumber = await resolveGroupSenderNumber(conn, sender);
        const requestedNumber = argument == null ? ownNumber : String(argument).replace(/\D/g, '');
        if (!ownNumber) {
            groupNotice = '🔒 I could not verify your number in this group. Please message me privately to pair.';
        } else if (requestedNumber !== ownNumber) {
            groupNotice = '🔒 In groups, you can only request a code for your own number. Run the command without a number to use yours.';
        } else {
            await react('⏳');
            const result = await requestCode(ownNumber);
            const text = describePairingResult(result).text;
            // Never quote the group message or send pairing data to the group.
            const sent = await conn.sendMessage(`${ownNumber}@s.whatsapp.net`, { text });
            groupNotice = sent == null
                ? 'Check your private chat for the pairing result. If it did not arrive, message me privately.'
                : '🔒 Pairing result sent to your private chat.';
        }
    } catch (error) {
        console.error('[pairing] Group request could not complete:', error?.name || 'Error');
        groupNotice = 'I could not send the pairing result privately. Please message me in a private chat.';
    }
    try { await conn.sendMessage(from, { text: groupNotice }); } catch {}
}

function describePairingResult(result) {
    if (result.code) return { text: `*Nobita-MD Pairing Code*\n\n${result.code}`, reaction: '✅' };
    if (result.alreadyConnected) return { text: 'ℹ️ This number is already connected. No new pairing code is needed.' };
    return { text: `❌ ${result.error}`, reaction: '❌' };
}

async function handlePairing(conn, mek, m, { from, isGroup, args, sender, senderNumber, command }) {
    const key = mek?.key || m?.key;
    const reply = (text) => mek?.key
        ? conn.sendMessage(from, { text }, { quoted: mek })
        : conn.sendMessage(from, { text });
    const react = async (emoji) => {
        if (!key) return;
        try { await conn.sendMessage(from, { react: { text: emoji, key } }); } catch {}
    };

    if (isGroup || from?.endsWith('@g.us')) {
        return handleGroupPairing(conn, from, sender, args?.[0], react);
    }

    let text;
    let reaction;
    let number = args?.[0] ?? senderNumber;
    if (args?.[0] == null && sender?.includes('@lid')) {
        // The board may pass the raw LID as senderNumber if lookup failed.
        if (String(number ?? '').replace(/\D/g, '') === sender.split('@')[0].replace(/\D/g, '')) number = '';
        try { number = (await lidToPhone(conn, sender)) || number; } catch {}
    }
    const phoneNumber = String(number ?? '').replace(/\D/g, '');
    if (phoneNumber.length < 10 || phoneNumber.length > 15) {
        text = `❌ Enter a valid number with country code. Usage: .${command === 'pair2' ? 'pair2' : 'pair'} <number>`;
        reaction = '❌';
    } else {
        await react('⏳');
        ({ text, reaction } = describePairingResult(await requestCode(phoneNumber)));
    }

    // Send through the existing Baileys socket, not HT50's reply helper.
    // Await works even if the active socket wrapper returns undefined.
    try {
        const sent = await reply(text);
        if (sent == null) {
            console.warn('[pairing] Socket returned no delivery confirmation.');
            return;
        }
    } catch (error) {
        console.error('[pairing] Could not send WhatsApp reply:', error?.name || 'Error');
        await react('❌');
        return;
    }
    if (reaction) await react(reaction);
}

const options = { desc: 'Get a pairing code for the bot', category: 'owner', filename: __filename };
cmd({ ...options, pattern: 'pair', use: '.pair <number>' }, handlePairing);
cmd({ ...options, pattern: 'pair2', alias: ['getpair2', 'clonebot'], use: '.pair2 <number>' }, handlePairing);
