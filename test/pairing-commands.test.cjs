const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const filename = path.join(__dirname, '..', 'plugins', 'pair2.js');
const source = fs.readFileSync(filename, 'utf8');
const number = '12025550101';
const sender = `${number}@s.whatsapp.net`;
const group = '10000000@g.us';
const code = 'ABC12345';
const make = (opts = {}) => {
    const commands = [];
    const calls = [];
    const sent = [];
    let now = 0;
    const run = vm.runInNewContext;
    const math = Object.create(Math);
    math.random = () => 0.999;
    run(source, {
        __filename: filename, URL, Math: math, Date: { now: () => now },
        require(id) {
            if (id === '../command') return { cmd: (info, handler) => commands.push({ ...info, handler }) };
            if (id === '../lib/functions') return { lidToPhone: opts.resolve || (async jid => jid.split('@')[0]) };
            if (id === 'axios') return { async get(url, options) {
                calls.push({ url, options });
                if (url.endsWith('/api/servers')) return { data: (opts.urls || ['https://one.invalid', 'https://two.invalid']).map(url => ({ url })) };
                return opts.request ? opts.request(url) : { data: { code } };
            } };
            throw Error('Unexpected import');
        }
    });
    const conn = { sendMessage(to, { text }) {
        sent.push({ to, text });
        if (opts.send) return opts.send(to, text);
        return Promise.resolve({ key: {} });
    } };
    return { calls, sent, commands, advance: ms => { now += ms; }, run: (name, from = sender, more = {}) => {
        const cmd = commands.find(x => x.pattern === name) || commands.find(x => x.alias.includes(name));
        return cmd.handler(conn, {}, {}, { from, sender, args: [], command: name, ...more });
    } };
};

for (const name of ['pair', 'pair2']) {
    test(`${name}: private chat receives one code and no false session confirmation`, async () => {
        const f = make();
        await f.run(name);
        assert.equal(f.sent.length, 1);
        assert.equal(f.sent[0].to, sender);
        assert.match(f.sent[0].text, new RegExp(code));
        assert.match(f.sent[0].text, /not connected until/);
        assert.equal(f.calls[1].options.params.number, number);
        assert.equal(f.calls[1].options.maxRedirects, 0);
    });
    test(`${name}: group receives confirmation only; code goes to requesting account`, async () => {
        const f = make();
        await f.run(name, group);
        assert.match(f.sent.find(x => x.to === sender).text, new RegExp(code));
        assert.doesNotMatch(f.sent.find(x => x.to === group).text, new RegExp(code));
    });
}

test('commands and aliases still share one handler', async () => {
    const f = make();
    assert.equal(f.commands[0].handler, f.commands[1].handler);
    for (const name of ['getpair', 'getpair2', 'clonebot']) await make().run(name);
});

test('do not route a self-issued command code to the other person in a private chat', async () => {
    const f = make();
    const other = '12025550102@s.whatsapp.net';
    await f.run('pair', other);
    assert.match(f.sent.find(x => x.to === sender).text, new RegExp(code));
    assert.doesNotMatch(f.sent.find(x => x.to === other).text, new RegExp(code));
});

test('resolved LID is used to DM the caller but the PN is used for pairing', async () => {
    const lid = '100000000012345@lid';
    const f = make({ resolve: async () => number });
    await f.run('pair', group, { sender: lid });
    assert.equal(f.calls[1].options.params.number, number);
    assert.equal(f.sent[0].to, lid);
});

test('unresolved LID and another person’s number never start pairing', async () => {
    const f = make();
    await f.run('pair2', group, { sender: '100000000012345@lid', args: [number] });
    await f.run('pair', group, { args: ['12025550102'] });
    assert.equal(f.calls.length, 0);
});

test('both commands share the in-flight lock and retry window', async () => {
    let complete;
    const ready = new Promise(resolve => { complete = resolve; });
    const f = make({ request: () => ready });
    const a = f.run('pair', group);
    await f.run('pair2');
    assert.equal(f.calls.length, 2);
    complete({ data: { code } });
    await a;
    await f.run('pair2');
    assert.equal(f.calls.length, 2);
    f.advance(120000);
    await f.run('pair2');
    assert.equal(f.calls.length, 4);
});

test('timeout or malformed response does not create a second attempt', async () => {
    for (const request of [() => { throw Object.assign(Error(), { code: 'ECONNABORTED' }); }, () => ({ data: { code: 'invalid' } })]) {
        const f = make({ request });
        await f.run('pair2');
        await f.run('pair');
        assert.equal(f.calls.length, 2);
        assert.match(f.sent[0].text, /Could not confirm/);
    }
});

test('a capacity rejection permits failover; already connected has no code', async () => {
    const f = make({ request: url => {
        if (url.includes('one.invalid')) throw Object.assign(Error(), { response: { status: 429 } });
        return { data: { status: 'already_connected' } };
    } });
    await f.run('pair');
    assert.equal(f.calls.length, 3);
    assert.match(f.sent[0].text, /already connected/);
});

test('failed group DM never exposes the code in the group', async () => {
    const f = make({ send(to) { if (to === sender) throw Error('DM failed'); } });
    await f.run('pair2', group);
    const notice = f.sent.find(x => x.to === group);
    assert.match(notice.text, /could not DM/);
    assert.doesNotMatch(notice.text, new RegExp(code));
});
