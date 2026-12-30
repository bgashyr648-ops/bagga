'use strict';

const { cmd } = require('../command');
const config = require('../config');

const PAYMENT_TYPES = ['requestPaymentMessage', 'sendPaymentMessage'];
const MAX_GROUPS = 8;
const MAX_RECORDS = 100;
const MAX_ALERTS = 20;
const MAX_AGE_MS = 5 * 60_000;
const TEST_WINDOW_MS = 30 * 60_000;
const sessions = new WeakMap();

function phoneJid(value) {
    const match = typeof value === 'string' && value.match(/^(\d{5,15})(?::\d+)?(?:@s\.whatsapp\.net)?$/);
    return match ? `${match[1]}@s.whatsapp.net` : null;
}

function participantJid(value) {
    if (typeof value !== 'string') return null;
    const match = value.match(/^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/);
    return match ? `${match[1]}@${match[2]}` : null;
}

function getController(conn, key) {
    if (key.fromMe === true) return phoneJid(conn.user?.id);
    const owner = phoneJid(config.OWNER_NUMBER);
    if (!owner) return null;
    return [key.participant, key.participantAlt].some(value => participantJid(value) === owner) ? owner : null;
}

function getPaymentType(content) {
    // Only inspect the outer card; do not walk into quotes, edited messages or text.
    if (!content || typeof content !== 'object') return null;
    if (content.ephemeralMessage && Object.keys(content).some(key => key !== 'ephemeralMessage' && key !== 'messageContextInfo' && content[key] != null)) return null;
    const message = content.ephemeralMessage ? content.ephemeralMessage.message : content;
    if (!message || typeof message !== 'object') return null;
    const present = PAYMENT_TYPES.filter(type => message[type] && typeof message[type] === 'object' && !Array.isArray(message[type]));
    if (present.length !== 1) return null;
    const other = Object.keys(message).filter(key => key !== present[0] && key !== 'messageContextInfo' && message[key] != null);
    return other.length ? null : present[0];
}

function detachIfIdle(conn, state) {
    if (!state.groups.size && typeof conn.ev.off === 'function') {
        conn.ev.off('messages.upsert', state.listener);
        sessions.delete(conn);
    }
}

function getSession(conn) {
    let state = sessions.get(conn);
    if (state) return state;
    state = { groups: new Map(), listener: null };
    state.listener = async ({ type, messages } = {}) => {
        if (type !== 'notify' || !Array.isArray(messages)) return;
        for (const message of messages) {
            const key = message?.key;
            const group = state.groups.get(key?.remoteJid);
            if (!group) continue;
            // Only recent incoming member events. Never infer a sender from a quote, name or group ID.
            if (key.fromMe !== false || typeof key.id !== 'string' || !key.id || key.id.length > 128) continue;
            const seconds = Number(message.messageTimestamp);
            const now = Date.now();
            const sentAt = seconds * 1000;
            if (!Number.isFinite(seconds) || sentAt < group.startedAt - 2000 || now - sentAt > MAX_AGE_MS || sentAt - now > 60_000) continue;
            const paymentType = getPaymentType(message.message);
            if (!paymentType) continue;
            if (group.seen.has(key.id) || group.seen.size >= MAX_RECORDS) continue;
            group.seen.add(key.id);
            const primary = participantJid(key.participant);
            const alternate = participantJid(key.participantAlt);
            // Prefer the group event's actual author key; an alternate is useful for matching an existing reference.
            const sender = primary || alternate;
            if (!sender) {
                group.unresolved++;
                continue;
            }
            let ref = group.senders.get(sender) || (alternate && group.senders.get(alternate));
            if (!ref) ref = `S${++group.lastSender}`;
            group.senders.set(sender, ref);
            if (primary && alternate) group.senders.set(alternate, ref);
            group.detected++;
            group.last = `${paymentType} / ${ref}`;
            if (group.attempts >= MAX_ALERTS) continue;
            group.attempts++;
            try {
                await conn.sendMessage(group.owner, {
                    text: `Anti-Payment test (${group.label})\nType: ${paymentType}\nSender reference: ${ref}\nDetection only. No message deleted or member removed.`
                });
                group.submitted++;
            } catch {
                group.failed++;
            }
        }
    };
    conn.ev.on('messages.upsert', state.listener);
    sessions.set(conn, state);
    return state;
}

cmd({
    pattern: 'antipaytest',
    desc: 'Owner-only payment card detection test; never deletes or removes members',
    category: 'owner',
    use: '.antipaytest on/off/status',
    filename: __filename
}, async (conn, mek, m, { args, reply }) => {
    const key = mek?.key;
    if (!key || typeof key.remoteJid !== 'string' || !/^\d+(?:-\d+)?@g\.us$/.test(key.remoteJid)) return reply('Run this in your private test group.');
    const owner = getController(conn, key);
    if (!owner) return reply('Only the bot account or configured owner can use this command.');
    const action = (args?.[0] || 'status').toLowerCase();
    const groupId = key.remoteJid;
    const existing = sessions.get(conn);
    const group = existing?.groups.get(groupId);
    if (action === 'status') {
        if (!group) return reply('Anti-Payment test: OFF.');
        return reply(`Anti-Payment test: ON (${group.label}). Detected: ${group.detected}; unresolved sender: ${group.unresolved}; alerts submitted: ${group.submitted}; send errors: ${group.failed}. Last: ${group.last || 'none'}. This is detection only.`);
    }
    if (action === 'off') {
        if (!group) return reply('Anti-Payment test: already OFF.');
        clearTimeout(group.timer);
        existing.groups.delete(groupId);
        detachIfIdle(conn, existing);
        return reply('Anti-Payment test: OFF for this group.');
    }
    if (action !== 'on') return reply('Usage: .antipaytest on/off/status');
    if (group) return reply(`Anti-Payment test: already ON (${group.label}).`);
    if (existing?.groups.size >= MAX_GROUPS) return reply('Too many test groups. Switch one OFF first.');
    const state = getSession(conn);
    const startedAt = Date.now();
    const label = `T${(state.lastGroup = (state.lastGroup || 0) + 1)}`;
    const timer = setTimeout(() => {
        state.groups.delete(groupId);
        detachIfIdle(conn, state);
    }, TEST_WINDOW_MS);
    timer.unref?.();
    state.groups.set(groupId, { owner, label, startedAt, timer, seen: new Set(), senders: new Map(), lastSender: 0, detected: 0, unresolved: 0, attempts: 0, submitted: 0, failed: 0, last: null });
    return reply(`Anti-Payment test: ON (${label}) for 30 minutes on this connection. Up to ${MAX_ALERTS} private alerts. No deletion or kicks. Re-enable after reconnect.`);
});
