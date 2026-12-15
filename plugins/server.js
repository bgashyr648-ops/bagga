const { cmd } = require('../command');
const axios = require('axios');
const { lidToPhone } = require('../lib/functions');
const {
    safeNewsletterMetadata,
    resolveChannelTarget,
    extractChannelName,
} = require('../lib/channelResolve');

// Base URL for server list API
const BASE_URL = 'https://husnainxmd.vercel.app/api';
const SERVERS_URL = 'https://husnainxmd.vercel.app/api/servers';

const EMOJI_GRAPHEME_RE = /(?:\p{Extended_Pictographic}|\u20E3|[\u{1F1E6}-\u{1F1FF}]{2})/u;
const graphemeSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('en', { granularity: 'grapheme' })
    : null;

// Function to fetch server list from API
async function getServers() {
    try {
        const response = await axios.get(SERVERS_URL, { timeout: 10000 });
        return response.data;
    } catch (error) {
        console.error('Error fetching servers:', error);
        throw error;
    }
}

// Function to get status emoji based on count
function getCountStatus(count) {
    if (count >= 50) return '🔴';
    if (count >= 40) return '🟣';
    if (count >= 30) return '🟡';
    if (count >= 20) return '🟠';
    if (count >= 10) return '🔵';
    return '🟢';
}

// Helper function to extract channel info from link/JID using channelResolve
async function getChannelInfo(conn, input) {
    const target = await resolveChannelTarget(conn, { q: input });
    let channelJid = target.jid;
    let channelName = target.name || '';
    const inviteId = target.inviteCode || null;

    if (!channelJid && inviteId) {
        try {
            const metadata = await safeNewsletterMetadata(conn, 'invite', inviteId);
            channelJid = metadata?.id || null;
            channelName = extractChannelName(metadata) || channelName || 'Unknown';
        } catch (_) {
            return null;
        }
    } else if (channelJid && !channelName) {
        try {
            const metadata = await safeNewsletterMetadata(conn, 'jid', channelJid);
            channelName = extractChannelName(metadata) || channelJid.split('@')[0];
        } catch (_) {
            channelName = channelJid.split('@')[0];
        }
    }

    if (!channelJid) return null;
    return { channelJid, channelName: channelName || 'Unknown', inviteId };
}

// Parse emojis using Unicode grapheme clusters
function parseEmojis(input) {
    const raw = String(input || '').trim();
    if (!raw) return [];
    const emojis = [];
    const seen = new Set();

    if (graphemeSegmenter) {
        for (const { segment } of graphemeSegmenter.segment(raw)) {
            const token = segment.trim();
            if (!token || token === ',' || token === '|') continue;
            if (EMOJI_GRAPHEME_RE.test(token) && !seen.has(token)) {
                seen.add(token);
                emojis.push(token);
            }
        }
    } else {
        for (const token of raw.split(/[\s,|]+/).filter(Boolean)) {
            if (EMOJI_GRAPHEME_RE.test(token) && !seen.has(token)) {
                seen.add(token);
                emojis.push(token);
            }
        }
    }

    return emojis;
}

function findServerIdInNode(node) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
        for (const child of node) {
            const found = findServerIdInNode(child);
            if (found) return found;
        }
        return null;
    }
    const attrs = node.attrs || {};
    if (attrs.server_id && /^\d+$/.test(String(attrs.server_id))) {
        return String(attrs.server_id);
    }
    if (node.tag === 'message' && (attrs.message_id || attrs.id) && /^\d+$/.test(String(attrs.message_id || attrs.id))) {
        return String(attrs.message_id || attrs.id);
    }
    if (node.content) return findServerIdInNode(node.content);
    return null;
}

function getUniqueReactionSockets(conn) {
    const active = global.activeSockets instanceof Map ? Array.from(global.activeSockets.values()) : [];
    const seen = new Set();
    const sockets = [];
    for (const sock of [conn, ...active]) {
        if (!sock || typeof sock.newsletterReactMessage !== 'function') continue;
        const userKey = sock.user?.id ? String(sock.user.id).split(':')[0].split('@')[0] : null;
        if (userKey && seen.has(userKey)) continue;
        if (userKey) seen.add(userKey);
        if (!sockets.includes(sock)) sockets.push(sock);
    }
    return sockets;
}

// ==================== STATUS COMMAND ====================
cmd({
    pattern: 'status',
    alias: ['serverstatus', 'stats', 'servers'],
    react: '📊',
    desc: 'Check server status and active users',
    category: 'owner',
    use: '.status',
    filename: __filename
}, async (conn, mek, m, { from, reply, react }) => {
    const safeReact = async (emoji) => {
        try {
            if (typeof react === 'function') return await react(emoji);
            const key = mek?.key || m?.key;
            if (key && conn?.sendMessage) {
                await conn.sendMessage(from, { react: { text: emoji, key } });
            }
        } catch (_) {}
    };

    try {
        await safeReact('⏳');

        const serversData = await getServers();
        const rawList = Array.isArray(serversData)
            ? serversData
            : (Array.isArray(serversData?.servers) ? serversData.servers : []);
        const servers = rawList.filter((s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url));

        if (servers.length === 0) {
            await safeReact('❌');
            return reply('❌ Failed to fetch server list.');
        }

        const serverStatus = await Promise.all(servers.map(async (server, idx) => {
            const baseServerUrl = String(server.url || '').replace(/\/+$/, '');
            const name = server.name || server.id || `Server ${idx + 1}`;
            let payload = null;
            let hadErrorResponse = false;

            try {
                const res = await axios.get(`${baseServerUrl}/active`, { timeout: 6000 });
                if (res.data && !res.data.error) {
                    payload = res.data;
                } else if (res.data?.error) {
                    hadErrorResponse = true;
                }
            } catch (_) {}

            if (!payload && server.id) {
                try {
                    const fallbackRes = await axios.get(
                        `${BASE_URL}/status/${encodeURIComponent(server.id)}`,
                        { timeout: 6000 }
                    );
                    if (fallbackRes.data && !fallbackRes.data.error) {
                        payload = fallbackRes.data;
                        hadErrorResponse = false;
                    } else if (fallbackRes.data?.error) {
                        hadErrorResponse = true;
                    }
                } catch (_) {}
            }

            if (payload) {
                const rawCount = payload.count ?? payload.activeSessions ?? payload.totalActive ?? 0;
                const count = Number.isFinite(Number(rawCount)) ? Number(rawCount) : 0;
                const rawLimit = payload.limit ?? payload.max_sessions ?? 50;
                const limit = Number.isFinite(Number(rawLimit)) && Number(rawLimit) > 0 ? Number(rawLimit) : 50;
                const statusEmoji = getCountStatus(count);

                return {
                    server: server.id || `server${idx + 1}`,
                    name,
                    count,
                    limit,
                    online: true,
                    statusIcon: statusEmoji,
                    statusText: 'ONLINE'
                };
            }

            return {
                server: server.id || `server${idx + 1}`,
                name,
                count: 0,
                limit: 50,
                online: false,
                statusIcon: hadErrorResponse ? '🟡' : '🔴',
                statusText: hadErrorResponse ? 'NO DATA' : 'OFFLINE'
            };
        }));

        let totalActive = 0;
        let totalLimit = 0;
        let onlineServers = 0;
        let offlineServers = 0;

        for (const s of serverStatus) {
            if (s.online) {
                totalActive += s.count;
                totalLimit += s.limit;
                onlineServers++;
            } else {
                offlineServers++;
            }
        }

        await safeReact('✅');

        let statusMessage = `╭──「 *SERVER STATUS* 」\n│\n`;
        statusMessage += `│ *📊 Overview*\n`;
        statusMessage += `│ Total: ${servers.length}\n`;
        statusMessage += `│ Online: ${onlineServers} | Offline: ${offlineServers}\n`;
        statusMessage += `│ Active: ${totalActive}/${totalLimit}\n`;
        statusMessage += `│\n`;
        statusMessage += `│━━━━━━━━━━━━━━━━━━━━\n`;

        serverStatus.forEach((s) => {
            statusMessage += `│ ${String(s.name).padEnd(9)}: ${s.count.toString().padStart(2)}/${s.limit} ${s.statusIcon} ${s.statusText}\n`;
        });

        statusMessage += `╰─────────────────`;

        await reply(statusMessage);
    } catch (error) {
        console.error('Status command error:', error);
        await safeReact('❌');
        await reply('❌ Error checking server status.');
    }
});

// ==================== PAIR COMMAND ====================
cmd({
    pattern: 'pair',
    alias: ['getpair', 'clonebot'],
    react: '✅',
    desc: 'Get pairing code for bot',
    category: 'owner',
    use: '.pair 923306137XXX',
    filename: __filename
}, async (conn, mek, m, { args, sender, senderNumber, reply, react }) => {
    try {
        if (typeof react === 'function') await react('⏳').catch(() => {});

        let phoneNumber;
        if (args[0]) {
            phoneNumber = args[0].trim().replace(/[^0-9]/g, '');
        } else if (sender && sender.includes('@lid')) {
            try {
                const convertedNumber = await lidToPhone(conn, sender);
                phoneNumber = convertedNumber ? convertedNumber.replace(/[^0-9]/g, '') : senderNumber;
            } catch (_) {
                phoneNumber = senderNumber;
            }
        } else {
            phoneNumber = senderNumber;
        }

        if (!phoneNumber || phoneNumber.length < 10 || phoneNumber.length > 15) {
            if (typeof react === 'function') await react('❌').catch(() => {});
            return reply('❌ Please provide a valid phone number without +\nExample: .pair 9233061XXX');
        }

        const serversData = await getServers();
        const servers = Array.isArray(serversData)
            ? serversData
            : (Array.isArray(serversData?.servers) ? serversData.servers : []);

        if (servers.length === 0) {
            if (typeof react === 'function') await react('❌').catch(() => {});
            return reply('❌ *No servers available!*');
        }

        const shuffled = [...servers].sort(() => Math.random() - 0.5);
        let pairingCode = null;
        let lastErr = null;

        for (const srv of shuffled.slice(0, 3)) {
            const srvUrl = String(srv.url || '').replace(/\/+$/, '');
            if (!srvUrl) continue;
            try {
                const response = await axios.get(`${srvUrl}/code`, {
                    params: { number: phoneNumber },
                    timeout: 20000
                });
                if (response.data && response.data.code) {
                    pairingCode = response.data.code;
                    break;
                }
            } catch (err) {
                lastErr = err;
            }
        }

        if (!pairingCode) {
            if (typeof react === 'function') await react('❌').catch(() => {});
            if (lastErr?.response) {
                return reply(`❌ Server error: ${lastErr.response.status}`);
            }
            return reply('❌ Failed to retrieve pairing code. Please try again later.');
        }

        if (typeof react === 'function') await react('✅').catch(() => {});
        await reply(`> *Nobita-MD PAIRING CODE*\n\n*Your pairing code is:* ${pairingCode}`);
        await reply(pairingCode);
    } catch (error) {
        console.error('Pair command error:', error);
        if (typeof react === 'function') await react('❌').catch(() => {});
        await reply('❌ An error occurred while getting pairing code. Please try again later.');
    }
});

// ==================== CHREACT COMMAND ====================
cmd({
    pattern: 'chreact',
    alias: ['channelreact', 'react', 'rp'],
    react: '🎯',
    desc: 'React to WhatsApp channel post',
    category: 'group',
    use: '.chreact <channel_post_url> [emojis]',
    filename: __filename
}, async (conn, mek, m, { from, args, q, quoted, reply, react }) => {
    const safeReact = async (emoji) => {
        try {
            if (typeof react === 'function') return await react(emoji);
            const key = mek?.key || m?.key;
            if (key && conn?.sendMessage) {
                await conn.sendMessage(from, { react: { text: emoji, key } });
            }
        } catch (_) {}
    };

    try {
        const quotedObj = (m && m.quoted) ? m.quoted : quoted;
        const rawInput = (q || (Array.isArray(args) ? args.join(' ') : '') || '').trim();

        if (!rawInput && !quotedObj) {
            return reply(
                `❌ *Please provide a channel post URL or reply to a forwarded channel post!*\n\n` +
                `*Example:*\n` +
                `.chreact https://whatsapp.com/channel/0029Vb5dDVO59PwTnL86j13J/123\n\n` +
                `*With custom emojis:*\n` +
                `.chreact https://whatsapp.com/channel/0029Vb5dDVO59PwTnL86j13J/123 ❤️,👍,🔥`
            );
        }

        let normalizedInput = rawInput;
        let inlinePostId = null;
        const jidSlashMatch = rawInput.match(/(12\d{10,22}@newsletter)\/(\d+)/i);
        if (jidSlashMatch) {
            inlinePostId = jidSlashMatch[2];
            normalizedInput = rawInput.replace(jidSlashMatch[0], jidSlashMatch[1]);
        }

        const activeList = global.activeSockets instanceof Map ? Array.from(global.activeSockets.values()) : [];
        const target = await resolveChannelTarget(conn, {
            q: normalizedInput,
            args: Array.isArray(args) ? args : [],
            quoted: quotedObj,
            from,
            sessions: activeList,
        });

        let channelJid = target.jid;
        let channelName = target.name;
        let postId = inlinePostId || target.serverId;
        let remainingText = String(target.remainingText || '').trim();

        if (!channelJid && target.inviteCode) {
            try {
                const meta = await safeNewsletterMetadata(conn, 'invite', target.inviteCode);
                channelJid = meta?.id || null;
                channelName = extractChannelName(meta) || channelName;
            } catch (_) {}
        } else if (channelJid && !channelName) {
            try {
                const meta = await safeNewsletterMetadata(conn, 'jid', channelJid);
                channelName = extractChannelName(meta) || channelName;
            } catch (_) {}
        }

        if (!channelJid && !target.inviteCode) {
            return reply(
                `❌ *Invalid URL or Channel Target!*\n\n` +
                `*Valid format:*\n` +
                `https://whatsapp.com/channel/CHANNEL_ID/POST_ID\n\n` +
                `*Example:*\n` +
                `.chreact https://whatsapp.com/channel/0029Vb5dDVO59PwTnL86j13J/123 ❤️,👍,🔥`
            );
        }

        if (!postId && remainingText) {
            const postTokenMatch = remainingText.match(/^(\d{1,12})(?:\s+|$)/);
            if (postTokenMatch) {
                postId = postTokenMatch[1];
                remainingText = remainingText.slice(postTokenMatch[0].length).trim();
            }
        }

        if (!postId && channelJid) {
            const sockets = getUniqueReactionSockets(conn);
            for (const sock of sockets.slice(0, 2)) {
                if (typeof sock.newsletterFetchMessages !== 'function') continue;
                try {
                    const updates = await sock.newsletterFetchMessages(channelJid, 3);
                    const foundId = findServerIdInNode(updates);
                    if (foundId) {
                        postId = foundId;
                        break;
                    }
                } catch (_) {}
            }
        }

        if (!postId) {
            return reply(
                `❌ *Post ID missing!*\n\n` +
                `Please include the post number at the end of the link or reply to a forwarded channel post.\n\n` +
                `*Example:*\n` +
                `.chreact https://whatsapp.com/channel/${target.inviteCode || 'CHANNEL_ID'}/123 ❤️,👍,🔥`
            );
        }

        let emojis = [];
        if (remainingText) {
            emojis = parseEmojis(remainingText);
            if (emojis.length === 0) {
                return reply(
                    `❌ *No valid emojis found!*\n` +
                    `*Example:* .chreact https://whatsapp.com/channel/${target.inviteCode || 'ID'}/${postId} 😂,❤️,🔥`
                );
            }
        } else {
            emojis = ['❤️', '👍', '🔥'];
        }

        await safeReact('⏳');

        const sockets = channelJid ? getUniqueReactionSockets(conn) : [];
        const reactTasks = sockets.map((sock, idx) => {
            const chosenEmoji = emojis[idx % emojis.length];
            return sock.newsletterReactMessage(channelJid, String(postId), chosenEmoji)
                .then(() => ({ ok: true, emoji: chosenEmoji }))
                .catch((err) => ({ ok: false, error: err?.message || String(err) }));
        });

        const canonicalPostUrl = target.inviteCode
            ? `https://whatsapp.com/channel/${target.inviteCode}/${postId}`
            : null;
        let externalOk = false;
        let externalError = null;
        const externalTask = canonicalPostUrl
            ? axios.get(`${BASE_URL}/react`, {
                params: { url: canonicalPostUrl, emojis: emojis.join(',') },
                timeout: 4500,
            }).then((res) => {
                if (res.status >= 200 && res.status < 300 && !res.data?.error) {
                    externalOk = true;
                } else {
                    externalError = res.data?.error || `HTTP ${res.status}`;
                }
            }).catch((err) => {
                externalError = err?.response?.status ? `HTTP ${err.response.status}` : (err?.message || 'Unavailable');
            })
            : Promise.resolve();

        const [socketResults] = await Promise.all([
            Promise.all(reactTasks),
            externalTask,
        ]);

        const succeeded = socketResults.filter((r) => r.ok);
        const failed = socketResults.filter((r) => !r.ok);

        if (succeeded.length === 0 && !externalOk) {
            await safeReact('❌');
            const reason = failed[0]?.error || (channelJid ? `API ${externalError || 'unavailable'} & no connected session succeeded` : 'Could not resolve channel JID');
            return reply(`❌ *Failed to send reactions!*\n\n*Reason:* ${reason}`);
        }

        await safeReact('✅');

        const usedEmojis = succeeded.length > 0
            ? [...new Set(succeeded.map((r) => r.emoji))]
            : emojis;

        const resultMessage =
            `✅ *Reactions sent successfully!*\n\n` +
            `📊 *Details:*\n` +
            `🎯 *Channel:* ${channelName || target.inviteCode || channelJid}\n` +
            (channelJid ? `🆔 *JID:* ${channelJid}\n` : '') +
            `📝 *Post:* ${postId}\n` +
            `😊 *Emojis:* ${usedEmojis.join(' ')}\n` +
            `⚡ *Sent via:* ${succeeded.length > 0 ? `${succeeded.length} active session(s)` : 'React API'}` +
            (succeeded.length > 0 && externalOk ? ' + React API' : '') +
            `\n\n> *Nobita-MD*`;

        return await reply(resultMessage);
    } catch (error) {
        console.error('React post error:', error);
        await safeReact('❌');
        return reply(`❌ *Error processing request!*\n\n*Error:* ${error.message}`);
    }
});
