'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MongoClient } = require('mongodb');
const { COLLECTION, HOURS_12, DUPLICATE, parseActivation, createTemporaryChannelReact } = require('../plugins/temporary-channel-react');

const uri = process.env.TEMP_REACT_TEST_MONGO_URI;
if (!uri || !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(uri)) {
    throw new Error('Point TEMP_REACT_TEST_MONGO_URI at a disposable local MongoDB instance.');
}

test('exact channel-only .react routing leaves the old post-link and aliases alone', () => {
    assert.deepEqual(parseActivation('react', ['https://whatsapp.com/channel/Example123', '❤️']), { invite: 'Example123', emoji: '❤️' });
    assert.equal(parseActivation('react', ['https://whatsapp.com/channel/Example123']).emoji, '👍');
    assert.equal(parseActivation('react', ['https://whatsapp.com/channel/Example123', '❤️👍']).emoji, null);
    assert.equal(parseActivation('react', ['https://whatsapp.com/channel/Example123/42', '❤️']), null);
    assert.equal(parseActivation('react', ['https://whatsapp.com.evil.test/channel/Example123']), null);
    assert.equal(parseActivation('chreact', ['https://whatsapp.com/channel/Example123']), null);
    assert.equal(parseActivation('react', []), null);
});

test('two boards using real MongoDB: permissions, atomic contention, expiry, restart and deduplication', async t => {
    const a = new MongoClient(uri, { serverSelectionTimeoutMS: 2500 }), b = new MongoClient(uri, { serverSelectionTimeoutMS: 2500 });
    const name = `react_test_${process.pid}_${Date.now()}`;
    const dbA = a.db(name), dbB = b.db(name);
    const col = dbA.collection(COLLECTION);
    const jid = '120363000000000001@newsletter';
    const legacy = '120363000000000002@newsletter';
    const scope = id => `${id}@s.whatsapp.net`;
    const sends = [];
    const socket = (id, role = 'ADMIN', target = jid) => ({
        user: { id: `${id}:2@s.whatsapp.net`, lid: `${id}@lid` },
        newsletterMetadata: async () => ({ id: target, viewer_metadata: { role } }),
        newsletterReactMessage: async (channel, post, emoji) => { sends.push({ id, channel, post, emoji }); },
    });
    const connA = socket('15550000001'), connB = socket('15550000002');
    function factory(db, conn) {
        return createTemporaryChannelReact({ getDb: () => db, isCurrentSocket: (_, seen) => conn === seen, isLegacyChannel: id => id === legacy });
    }
    let A = factory(dbA, connA);
    const B = factory(dbB, connB);
    const emoji = { invite: 'Example123', emoji: '❤️' };
    const invoke = async (board, conn, id, fromMe = true, from = scope(id)) => {
        let reply;
        await board.handleCommand(conn, { key: { fromMe } }, { from, sanitizedNumber: id, reply: value => { reply = value; } }, emoji);
        return reply;
    };
    try {
        await t.test('rejects foreign senders, unverified role, permanent channels and DB failure', async () => {
            assert.match(await invoke(A, connA, '15550000001', false), /self-chat/);
            assert.match(await invoke(A, connA, '15550000001', true, scope('15550000002')), /self-chat/);
            const subscriber = socket('15550000001', 'SUBSCRIBER');
            assert.match(await invoke(factory(dbA, subscriber), subscriber, '15550000001'), /verify nahi/);
            const permanent = socket('15550000001', 'OWNER', legacy);
            assert.match(await invoke(factory(dbA, permanent), permanent, '15550000001'), /permanent/);
            assert.match(await invoke(factory(null, connA), connA, '15550000001'), /confirm nahi/);
            assert.equal(await col.countDocuments(), 0);
        });
        await t.test('cross-process-equivalent race has one winner; a duplicate cannot renew', async () => {
            const results = await Promise.all(Array.from({ length: 30 }, (_, i) => i % 2
                ? invoke(A, connA, '15550000001') : invoke(B, connB, '15550000002')));
            assert.equal(results.filter(x => x.startsWith('Auto React active')).length, 1);
            assert.equal(results.filter(x => x === DUPLICATE).length, 29);
            const lock = await col.findOne({ _id: jid });
            assert.equal(lock.expiresAt - lock.startedAt, HOURS_12);
            assert.equal(await col.countDocuments(), 1);
            const indexes = await col.indexes();
            assert.equal(indexes.find(i => i.name === 'expiresAt_ttl').expireAfterSeconds, 0);
            assert.equal((await col.findOne({ _id: jid })).expiresAt.getTime(), lock.expiresAt.getTime());
        });
        await t.test('only winning account reacts; restart retains expiry and duplicate-post claims', async () => {
            const lock = await col.findOne({ _id: jid });
            const post = { key: { remoteJid: jid, server_id: '42' }, messageTimestamp: Math.ceil(lock.startedAt.getTime() / 1000), message: { imageMessage: {} } };
            assert.equal(await A.handlePost(connA, '', post, 'append'), false);
            assert.equal(await B.handlePost(connB, '', post, 'append'), false);
            const futureSocket = lock.accountJid === scope('15550000001') ? connA : connB;
            const first = [...await Promise.all(Array.from({ length: 12 }, () => A.handlePost(connA, '', post, 'notify'))), ...await Promise.all(Array.from({ length: 12 }, () => B.handlePost(connB, '', post, 'notify')))];
            assert.equal(first.filter(Boolean).length, 1);
            assert.equal(sends[0].id, lock.accountJid.split('@')[0]);
            const reconnectClient = new MongoClient(uri, { serverSelectionTimeoutMS: 2500 });
            try {
                const restarted = factory(reconnectClient.db(name), futureSocket);
                assert.equal(await restarted.handlePost(futureSocket, '', post, 'notify'), false);
                assert.equal(await restarted.handlePost(futureSocket, '', { ...post, key: { ...post.key, server_id: '43' } }, 'notify'), true);
                assert.equal((await col.findOne({ _id: jid })).expiresAt.getTime(), lock.expiresAt.getTime());
            } finally { await reconnectClient.close(); }
        });
        await t.test('expired row stops sending even before TTL cleanup; only one new activation wins', async () => {
            // Test expiry without waiting 12 hours, leaving the expired row in place until the TTL monitor runs.
            const lock = await col.findOne({ _id: jid });
            await col.updateOne({ _id: jid }, { $set: { expiresAt: new Date(Date.now() - 2000) } });
            const post = { key: { remoteJid: jid, server_id: '90' }, messageTimestamp: Math.ceil(lock.startedAt.getTime() / 1000), message: { conversation: 'after' } };
            assert.equal(await A.handlePost(connA, '', post, 'notify'), false);
            assert.equal(await B.handlePost(connB, '', post, 'notify'), false);
            const second = await Promise.all([A.acquire(jid, scope('15550000001'), '👍'), B.acquire(jid, scope('15550000002'), '👍')]);
            assert.equal(second.filter(Boolean).length, 1);
            assert.equal(await col.countDocuments(), 1);
            assert.equal((await col.findOne({ _id: jid })).claimedPosts.length, 0);
        });
    } finally {
        await dbA.dropDatabase();
        await Promise.all([a.close(), b.close()]);
    }
});

test('HT50 existing loader imports the BAGGA plugin and preserves the normal router', {
    skip: !process.env.HT50_INDEX_PATH && 'Set HT50_INDEX_PATH to the paired HT50 review checkout.'
}, async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(process.env.HT50_INDEX_PATH, 'utf8');
    const loader = source.slice(source.indexOf('const boardPluginHooks = new Map();'), source.indexOf('\nsetInterval(() => {'));
    const dispatch = source.slice(source.indexOf('                if (boardPluginHooks.size && await'), source.indexOf('\n            for (const command of events.commands)'));
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 2500 });
    const db = client.db(`react_plugin_test_${process.pid}_${Date.now()}`);
    const jid = '120363000000000003@newsletter';
    const replies = [], legacy = [], reactions = [];
    const conn = {
        user: { id: '15550000003:2@s.whatsapp.net' },
        newsletterMetadata: async () => ({ id: jid, viewer_metadata: { role: 'OWNER' } }),
        newsletterReactMessage: async (...args) => { reactions.push(args); },
    };
    const activeSockets = new Map([['15550000003', conn]]);
    const fsSync = {
        existsSync: file => !file.endsWith('newsletters.js'),
        readdirSync: () => ['temporary-channel-react.js'],
        statSync: () => ({ isFile: () => true }),
    };
    let legacyRegistered = 0;
    const fakeRequire = id => id === './lib/custom-commands' ? () => { legacyRegistered++; } : require(id);
    const construct = new AsyncFunction('require', 'fsSync', 'fs', 'path', '__dirname', 'pluginFolder', 'downloadAndLoadPlugins', 'db', 'activeSockets', 'newsletterJids', `${loader}\nawait loadPlugins(); await loadPlugins(); return { boardPluginHooks, runBoardPluginHook };`);
    try {
        const host = await construct(fakeRequire, fsSync, fsSync, path, path.resolve(__dirname, '..'), path.resolve(__dirname, '../plugins'), async () => {}, db, activeSockets, []);
        assert.equal(host.boardPluginHooks.size, 1);
        assert.equal(host.boardPluginHooks.values().next().value.beforeCommand.length, 1);
        assert.equal(legacyRegistered, 2);
        const route = new AsyncFunction('boardPluginHooks', 'runBoardPluginHook', 'conn', 'mek', 'm', 'context', 'cmdName', 'events', 'from', 'reply', `if (true) {${dispatch}`);
        const run = async args => {
            const reply = text => replies.push(text);
            const from = '15550000003@s.whatsapp.net';
            return route(host.boardPluginHooks, host.runBoardPluginHook, conn, { key: { fromMe: true } }, {}, { args, from, reply, sanitizedNumber: '15550000003' }, 'react', {
                commands: [{ pattern: 'chreact', alias: ['react'], function: async () => { legacy.push(args[0]); } }]
            }, from, reply);
        };
        await run(['https://whatsapp.com/channel/Example123', '❤️']);
        await run(['https://whatsapp.com/channel/Example123/99']);
        assert.match(replies[0], /^Auto React active/);
        assert.deepEqual(legacy, ['https://whatsapp.com/channel/Example123/99']);
        const lock = await db.collection(COLLECTION).findOne({ _id: jid });
        await host.runBoardPluginHook('messagesUpsert', { conn, session: '15550000003', type: 'notify', messages: [
            { key: { remoteJid: jid, server_id: '99' }, messageTimestamp: Math.ceil(lock.startedAt.getTime() / 1000), message: { conversation: 'test' } },
        ] });
        assert.deepEqual(reactions, [[jid, '99', '❤️']]);
    } finally { await db.dropDatabase(); await client.close(); }
});
