const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

function load(name) {
    const filename = resolve(__dirname, `../plugins/tool-${name}.js`);
    let registration;
    runInNewContext(readFileSync(filename, 'utf8'), {
        __filename: filename,
        require(id) {
            assert.equal(id, '../command');
            return { cmd(meta, handler) { registration = { meta, handler }; } };
        },
    });
    assert.equal(registration.meta.pattern, name);
    assert.equal(registration.meta.category, 'utility');
    assert.ok(registration.meta.desc);
    return async (args, prefix = '.') => {
        const output = [];
        await registration.handler({}, {}, {}, { args, userConfig: { PREFIX: prefix }, reply: text => output.push(text) });
        assert.equal(output.length, 1);
        return output[0];
    };
}
const biz = load('bizdays');
const unit = load('unitprice');
test('weekday count crosses a year and includes both dates', async () => assert.match(await biz(['2026-12-28', '2027-01-08']), /Weekdays: 10\nWeekend days: 2/));
test('weekday count supports leap days and single weekends', async () => {
    assert.match(await biz(['2028-02-29', '2028-02-29']), /Weekdays: 1/);
    assert.match(await biz(['2026-12-27', '2026-12-27']), /Weekdays: 0\nWeekend days: 1/);
});
test('invalid, reversed, and missing dates get safe replies', async () => {
    assert.match(await biz(['2026-02-29', '2026-03-01']), /valid dates/);
    assert.match(await biz(['2026-03-02', '2026-03-01']), /start date first/);
    assert.match(await biz([], '!'), /!bizdays/);
});
test('unit prices compare packs of different sizes', async () => assert.match(await unit(['240', '500', '450', '1000']), /0\.4800[\s\S]*0\.4500[\s\S]*Offer 2 costs less/));
test('unit price compares exact amounts even when display rounds to a tie', async () => assert.match(await unit(['1.00', '1000000', '1.01', '1000000']), /Offer 1 costs less/));
test('unit price handles equal offers and zero price', async () => {
    assert.match(await unit(['1.10', '2', '2.20', '4']), /Same price/);
    assert.match(await unit(['3', '1', '0', '5']), /Offer 2 costs less/);
});
test('unit price rejects invalid values and respects configured prefix', async () => {
    for (const args of [[], ['1','0','2','4'], ['-1','2','2','4'], ['1e5','2','2','4'], ['1','2.5','2','4']]) {
        assert.match(await unit(args, '!'), /!unitprice/);
    }
});
