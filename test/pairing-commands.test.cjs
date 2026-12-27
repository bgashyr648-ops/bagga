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
                if (url.endsWith('/api/servers') && opts.directory) return opts.directory();
                if (url.endsWith('/api/servers')) return { data: (opts.urls || ['https://one.invalid', 'https://two.invalid']).map(url => ({ url })) };
                return opts.request ? opts.request(url) : { data: { code } };
            } };
            throw Error('Unexpected import');
        }
    });
    const conn = { sendMessage(to, { text, react }) {
        if (react) return opts.react?.(react);
        sent.push({ to, text });
        if (opts.send) return opts.send(to, text);
        return Promise.resolve({ key: {} });
    } };
    return { calls, sent, commands, advance: ms => { now += ms; }, run: (name, from = sender, more = {}) => {
        const cmd = commands.find(x => x.pattern === name) || commands.find(x => x.alias.includes(name));
        return cmd.handler(conn, opts.react ? { key: {} } : {}, {}, { from, sender, senderNumber: number, args: [], command: name, ...more });
    } };
};

for (const name of ['pair', 'pair2']) {
    test(`${name}: private chat receives one code and no false session confirmation`, async () => {
        const f = make();
        await f.run(name);
        assert.equal(f.sent.length, 1);
        assert.equal(f.sent[0].to, sender);
        assert.match(f.sent[0].text, new RegExp(code));
        assert.doesNotMatch(f.sent[0].text, /connected/i);
        assert.equal(f.calls[1].options.params.number, number);
        assert.equal(f.calls[1].options.maxRedirects, 0);
    });
    test(`${name}: group request gets the code in the same group`, async () => {
        const f = make();
        await f.run(name, group);
        assert.equal(f.sent.length, 1);
        assert.equal(f.sent[0].to, group);
        assert.match(f.sent[0].text, new RegExp(code));
    });
}

test('commands and aliases still share one handler', async () => {
    const f = make();
    assert.equal(f.commands[0].handler, f.commands[1].handler);
    for (const name of ['getpair', 'getpair2', 'clonebot']) await make().run(name);
});

test('an explicit number is accepted and the reply stays in the invoking private chat', async () => {
    const f = make();
    await f.run('pair', sender, { args: ['12025550102'] });
    assert.equal(f.calls[1].options.params.number, '12025550102');
    assert.equal(f.sent[0].to, sender);
});

test('resolved LID uses the phone number and keeps the response in its original group', async () => {
    const lid = '100000000012345@lid';
    const f = make({ resolve: async () => number });
    await f.run('pair', group, { sender: lid, senderNumber: lid.split('@')[0] });
    assert.equal(f.calls[1].options.params.number, number);
    assert.equal(f.sent[0].to, group);
});

test('unresolved LID is not passed to the backend as a phone number', async () => {
    const f = make();
    await f.run('pair2', group, { sender: '100000000012345@lid', senderNumber: '100000000012345' });
    assert.equal(f.calls.length, 0);
});

test('both commands share the in-flight lock and retry window', async () => {
    let complete;
    const ready = new Promise(resolve => { complete = resolve; });
    const f = make({ request: () => ready });
    const a = f.run('pair', group);
    await new Promise(setImmediate);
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

test('failed delivery does not issue another code during the same attempt window', async () => {
    const f = make({ send() { throw Error('Delivery failed'); } });
    await assert.rejects(f.run('pair2', group), /Delivery failed/);
    await assert.rejects(f.run('pair', group), /Delivery failed/);
    assert.equal(f.calls.length, 2);
});

for (const [name, chat] of [['pair', sender], ['pair2', group]]) {
    test(`${name} sends the code even when its progress reaction never settles`, async () => {
        const f = make({ react: () => new Promise(() => {}) });
        await f.run(name, chat);
        assert.match(f.sent[0].text, new RegExp(code));
        assert.equal(f.sent[0].to, chat);
    });
}

test('shares a directory fetch across callers, reuses it briefly, and refreshes after expiry', async () => {
    let finish;
    const directory = new Promise(resolve => { finish = resolve; });
    const f = make({ directory: () => directory });
    const count = () => f.calls.filter(call => call.url.endsWith('/api/servers')).length;
    const a = f.run('pair');
    const b = f.run('pair2', group, { args: ['12025550102'] });
    assert.equal(count(), 1);
    finish({ data: [{ url: 'https://one.invalid' }] });
    await Promise.all([a, b]);
    await f.run('pair', sender, { args: ['12025550103'] });
    assert.equal(count(), 1);
    f.advance(30000);
    await f.run('pair2', group, { args: ['12025550104'] });
    assert.equal(count(), 2);
});

test('does not cache a failed server lookup', async () => {
    let lookups = 0;
    const f = make({ directory() {
        if (++lookups === 1) throw Error('unavailable');
        return { data: [{ url: 'https://one.invalid' }] };
    } });
    await f.run('pair');
    await f.run('pair2', group);
    assert.equal(lookups, 2);
    assert.match(f.sent[1].text, new RegExp(code));
});

test('server pending response never triggers another attempt', async () => {
    const f = make({ request() {
        throw Object.assign(Error(), { response: { status: 409, data: { status: 'pairing_pending' } } });
    } });
    await f.run('pair');
    await f.run('pair2', group);
    assert.equal(f.calls.length, 2);
    assert.match(f.sent[0].text, /already pending/);
});
