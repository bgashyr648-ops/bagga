const { cmd } = require('../command');

function price(value) {
    if (typeof value !== 'string' || !/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function quantity(value) {
    return typeof value === 'string' && /^[1-9]\d{0,6}$/.test(value) ? BigInt(value) : null;
}

function display(cents, units) {
    const rounded = (cents * 100n + units / 2n) / units;
    return `${rounded / 10000n}.${String(rounded % 10000n).padStart(4, '0')}`;
}

cmd({
    pattern: 'unitprice', category: 'utility',
    desc: 'Compare two offers by cost per piece, gram, or other shared unit',
    use: '.unitprice 240 500 450 1000', filename: __filename,
}, async (_conn, _mek, _m, { args, reply, userConfig }) => {
    const usage = `Usage: ${userConfig?.PREFIX || '.'}unitprice <price1> <qty1> <price2> <qty2>\nUse the same currency and unit for both offers. Quantities must be positive whole numbers.`;
    if (!Array.isArray(args) || args.length !== 4) return reply(usage);
    const [p1, q1, p2, q2] = [price(args[0]), quantity(args[1]), price(args[2]), quantity(args[3])];
    if ([p1, q1, p2, q2].includes(null)) return reply(usage);
    const left = p1 * q2;
    const right = p2 * q1;
    const verdict = left === right ? 'Same price per unit.' : `Offer ${left < right ? 1 : 2} costs less per unit.`;
    return reply(`Offer 1: ${display(p1, q1)} per unit\nOffer 2: ${display(p2, q2)} per unit\n${verdict}`);
});
