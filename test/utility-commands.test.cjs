const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(file) {
    const filename = path.resolve(__dirname, '../plugins', file);
    let command;
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        __filename: filename,
        require(id) {
            assert.equal(id, '../command');
            return { cmd(meta, handler) { command = { ...meta, handler }; } };
        },
    });
    return command;
}

const count = load('tool-textcount.js');
const convert = load('tool-timeconvert.js');
const run = async (cmd, context = {}) => {
    const replies = [];
    await cmd.handler({}, {}, {}, { reply: text => replies.push(text), ...context });
    assert.equal(replies.length, 1);
    return replies[0];
};

for (const command of [count, convert]) {
    test(`${command.pattern}: registry metadata is visible to menu/help`, () => {
        assert.equal(command.category, 'utility');
        assert.match(command.use, new RegExp(`^\\.${command.pattern} `));
        assert.ok(command.desc && command.filename);
        assert.notEqual(command.dontAddCommandList, true);
    });
}

test('textcount uses raw body with a configurable prefix and counts emoji as one character', async () => {
    const answer = await run(count, { body: '!TeXtCoUnT A  👩‍💻\r\nB', q: 'wrong', userConfig: { PREFIX: '!' } });
    assert.match(answer, /Words: 2\nCharacters: 6\nLines: 2/);
    assert.doesNotMatch(answer, /👩‍💻/);
});

test('textcount accepts ordinary and extended quoted text', async () => {
    for (const quoted of [{ conversation: 'NOBITA MD' }, { extendedTextMessage: { text: 'NOBITA MD' } }]) {
        assert.match(await run(count, { body: '.textcount', quoted }), /Words: 2\nCharacters: 9\nLines: 1/);
    }
});

test('textcount handles Urdu/Punjabi text and counts combining marks together', async () => {
    assert.match(await run(count, { q: 'سلام دنیا' }), /Words: 2/);
    assert.match(await run(count, { q: 'e\u0301' }), /Characters: 1/);
});

test('textcount handles missing, non-text, malformed and oversized input', async () => {
    for (const context of [{}, { quoted: { imageMessage: {} } }, { q: {} }]) {
        assert.match(await run(count, context), /Usage:/);
    }
    assert.match(await run(count, { q: 'a'.repeat(5001) }), /too long/);
});

test('timeconvert returns multiple time zones and crosses midnight correctly', async () => {
    const answer = await run(convert, { args: ['2026-12-27T23:30Z', 'Asia/Karachi', 'America/New_York'] });
    assert.match(answer, /Asia\/Karachi: 28 Dec 2026, 04:30 GMT\+05:00/);
    assert.match(answer, /America\/New_York: 27 Dec 2026, 18:30 GMT-05:00/);
});

test('timeconvert respects different daylight saving offsets', async () => {
    assert.match(await run(convert, { args: ['2026-07-01T23:30Z', 'America/New_York'] }), /19:30 GMT-04:00/);
    assert.match(await run(convert, { args: ['2028-02-29T00:05+05:00', 'UTC'] }), /28 Feb 2028, 19:05 GMT/);
});

test('timeconvert rejects ambiguous, impossible and malformed timestamps', async () => {
    for (const input of ['2026-02-30T12:00Z', '2026-12-27T15:00', '2026-12-27T24:00Z', '2026-12-27T15:00+14:30', {}]) {
        assert.match(await run(convert, { args: [input, 'UTC'] }), /valid date and time/);
    }
});

test('timeconvert rejects unknown zones and bounds argument count', async () => {
    assert.match(await run(convert, { args: ['2026-12-27T15:00Z', 'Europe/Nope'] }), /Unknown time zone/);
    assert.match(await run(convert, { args: ['2026-12-27T15:00Z', '@everyone'] }), /time-zone name/);
    assert.match(await run(convert, { args: ['2026-12-27T15:00Z', ...Array(6).fill('UTC')], userConfig: { PREFIX: '!' } }), /Usage: !timeconvert/);
});
