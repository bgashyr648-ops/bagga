'use strict';

const { randomUUID } = require('node:crypto');
const COLLECTION = 'temporary_channel_react_locks';
const HOURS_12 = 12 * 60 * 60 * 1000;
const DUPLICATE = 'Is channel par pehle se Auto React command active hai. Aap 12 hours complete hone ke baad dobara try karein.';
const CHANNEL = /^\d{12,25}@newsletter$/;
const POST_ID = /^[1-9]\d{0,23}$/;
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const options = { returnDocument: 'after', writeConcern: { w: 'majority' }, timeoutMS: 5000 };

function accountAddress(jid) {
    return typeof jid === 'string' ? jid.replace(/:\d+(?=@)/, '') : '';
}

function parseActivation(command, args) {
    if (command !== 'react') return null;
    const match = String(args[0] || '').match(/^https:\/\/(?:www\.)?whatsapp\.com\/channel\/([a-z0-9_-]{8,64})\/?(?:\?[^#\s]*)?$/i);
    if (!match) return null; // Post links, forwarded posts and all other existing inputs stay with the legacy handler.
    const emoji = args[1] || '👍';
    const emojiLike = /(?:\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3)/u;
    const valid = args.length <= 2 && emoji.length <= 32 && emojiLike.test(emoji) && [...segmenter.segment(emoji)].length === 1;
    return { invite: match[1], emoji: valid ? emoji : null };
}

function createTemporaryChannelReact({ getDb, isCurrentSocket, isLegacyChannel, warn = () => {}, now = Date.now }) {
    const ready = new WeakMap();
    async function collection() {
        const db = getDb();
        if (!db) throw new Error('MongoDB unavailable');
        const col = db.collection(COLLECTION);
        if (!ready.has(db)) {
            const init = col.createIndex({ expiresAt: 1 }, { name: 'expiresAt_ttl', expireAfterSeconds: 0, timeoutMS: 5000 })
                .catch(error => { ready.delete(db); throw error; });
            ready.set(db, init);
        }
        await ready.get(db);
        return col;
    }

    async function acquire(channel, accountJid, emoji) {
        const col = await collection();
        const token = randomUUID();
        // Only one document per canonical channel. MongoDB's clock decides expiry.
        const expired = { $lte: [{ $ifNull: ['$expiresAt', new Date(0)] }, '$$NOW'] };
        const replaceWhenExpired = (value, field) => ({ $cond: [expired, value, `$${field}`] });
        const pipeline = [{ $set: {
            token: replaceWhenExpired({ $literal: token }, 'token'),
            accountJid: replaceWhenExpired({ $literal: accountJid }, 'accountJid'),
            emoji: replaceWhenExpired({ $literal: emoji }, 'emoji'),
            startedAt: replaceWhenExpired('$$NOW', 'startedAt'),
            expiresAt: replaceWhenExpired({ $add: ['$$NOW', HOURS_12] }, 'expiresAt'),
            claimedPosts: replaceWhenExpired({ $literal: [] }, 'claimedPosts'),
        } }];
        let doc;
        try {
            doc = await col.findOneAndUpdate({ _id: channel }, pipeline, { ...options, upsert: true });
        } catch (error) {
            if (error.code !== 11000) throw error;
            // Concurrent insert: re-evaluate the now-existing lock without another upsert.
            doc = await col.findOneAndUpdate({ _id: channel }, pipeline, options);
            if (!doc) throw new Error('Channel changed during lock acquisition');
        }
        return doc?.token === token ? doc : null;
    }

    async function handleCommand(conn, mek, context, activation) {
        const { from, reply, sanitizedNumber } = context;
        const accountJid = accountAddress(conn.user?.id);
        const selfChat = [accountJid, accountAddress(conn.user?.lid)].filter(Boolean).includes(accountAddress(from));
        if (mek.key?.fromMe !== true || !selfChat || !isCurrentSocket(sanitizedNumber, conn) || !/^\d+@s\.whatsapp\.net$/.test(accountJid)) {
            return reply('Auto React apne linked bot account ki self-chat se activate karein.');
        }
        if (!activation.emoji) return reply('Sirf ek emoji dein. Example: .react <channel-link> ❤️');
        try {
            // Ask the current account only; never use a shared cache or another session for role checks.
            const metadata = conn._origNewsletterMetadata || conn.newsletterMetadata;
            const meta = await metadata.call(conn, 'invite', activation.invite);
            if (!CHANNEL.test(meta?.id || '') || !['OWNER', 'ADMIN'].includes(meta?.viewer_metadata?.role)) {
                return reply('Is linked account ka channel admin/owner access verify nahi hua. Auto React activate nahi hui.');
            }
            if (!isCurrentSocket(sanitizedNumber, conn)) return reply('Bot connection change hui. Dobara try karein.');
            if (isLegacyChannel(meta.id)) return reply('Is channel par existing permanent Auto React hai. Uski settings unchanged rahengi.');
            const lock = await acquire(meta.id, accountJid, activation.emoji);
            if (!lock) return reply(DUPLICATE);
            const expiry = new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short',
            }).format(lock.expiresAt);
            return reply(`Auto React active: ${activation.emoji}\nExpiry: ${expiry} Pakistan time\nSirf isi linked account se.`);
        } catch (error) {
            warn('activation', error);
            return reply('Auto React activation confirm nahi ho saki. Thori der baad dobara try karein.');
        }
    }

    async function handlePost(conn, session, message, type) {
        const channel = message?.key?.remoteJid;
        const serverId = String(message?.key?.server_id ?? '');
        const postedAt = Number(message?.messageTimestamp) * 1000;
        const accountJid = accountAddress(conn.user?.id);
        // History is not replayed. Require the server's post ID, not an arbitrary client message ID.
        const content = message?.message;
        if (type !== 'notify' || !CHANNEL.test(channel || '') || !POST_ID.test(serverId) ||
            !Number.isSafeInteger(postedAt) || postedAt <= 0 || !content ||
            !(content.conversation || content.extendedTextMessage || content.imageMessage || content.videoMessage ||
              content.documentMessage || content.audioMessage || content.stickerMessage || content.pollCreationMessage ||
              content.pollCreationMessageV2 || content.pollCreationMessageV3 || content.albumMessage) ||
            !getDb() || isLegacyChannel(channel) || !isCurrentSocket(session, conn) ||
            typeof conn.newsletterReactMessage !== 'function') return false;
        try {
            const col = await collection();
            const claimed = await col.findOneAndUpdate({
                _id: channel,
                accountJid,
                startedAt: { $lte: new Date(postedAt) },
                claimedPosts: { $ne: serverId },
                'claimedPosts.4095': { $exists: false },
                $expr: { $gt: ['$expiresAt', '$$NOW'] },
            }, { $addToSet: { claimedPosts: serverId } }, options);
            if (!claimed || now() >= claimed.expiresAt.getTime() || !isCurrentSocket(session, conn) || isLegacyChannel(channel)) return false;
            // A timeout can mean WhatsApp already accepted the reaction. No automatic replay of ambiguous sends.
            await conn.newsletterReactMessage(channel, serverId, claimed.emoji);
            return true;
        } catch (error) {
            warn('post', error);
            return false;
        }
    }

    return { acquire, handleCommand, handlePost };
}

// Older HT50 versions can load this plugin safely; it activates only when
// the existing loader supplies the lifecycle and MongoDB hooks.
function initBoardPlugin({ getDb, isCurrentSocket, isLegacyChannel, onBeforeCommand, onMessagesUpsert }) {
    const feature = createTemporaryChannelReact({
        getDb, isCurrentSocket, isLegacyChannel,
        warn: (operation, error) => console.warn(`[Temporary Channel React] ${operation} failed`, {
            name: error?.name, code: error?.code,
        }),
    });
    onBeforeCommand(async ({ conn, mek, context, name }) => {
        const activation = parseActivation(name, context.args);
        if (!activation) return false;
        await feature.handleCommand(conn, mek, context, activation);
        return true;
    });
    onMessagesUpsert(async ({ conn, session, messages, type }) => {
        if (type !== 'notify' || !Array.isArray(messages)) return;
        for (const message of messages) {
            await feature.handlePost(conn, session, message, type);
        }
    });
}

module.exports = { COLLECTION, HOURS_12, DUPLICATE, createTemporaryChannelReact, parseActivation, initBoardPlugin };
