const { cmd } = require('../command');

const usage = '.unitprice 450 500g | 800 1kg';
const units = new Map([
    ['g', ['kg', 1n]], ['kg', ['kg', 1000n]],
    ['ml', ['L', 1n]], ['l', ['L', 1000n]],
    ['pc', ['pc', 1n]], ['pcs', ['pc', 1n]]
]);

function scaled(value) {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

function offer(input) {
    const match = /^(\d{1,8}(?:\.\d{1,3})?)\s+(\d{1,8}(?:\.\d{1,3})?)\s*(kg|g|ml|l|pcs?)$/i.exec(input.trim());
    if (!match) return null;
    const price = scaled(match[1]);
    const quantity = scaled(match[2]);
    const [per, factor] = units.get(match[3].toLowerCase());
    if (quantity === 0n || (per === 'pc' && quantity % 1000n !== 0n)) return null;
    return { price, size: quantity * factor, per };
}

function rate({ price, size, per }) {
    const numerator = price * (per === 'pc' ? 100n : 100000n);
    const cents = (numerator + size / 2n) / size;
    return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')} / ${per}`;
}

cmd({
    pattern: 'unitprice',
    desc: 'Compare two pack prices per kg, litre or piece in the same currency.',
    category: 'utility',
    use: usage,
    filename: __filename
}, async (conn, mek, m, { args = [], reply }) => {
    if (args.length > 16) return reply(`Usage: ${usage}`);
    const input = args.join(' ');
    const parts = input.length <= 120 ? input.split('|') : [];
    const a = parts.length === 2 ? offer(parts[0]) : null;
    const b = parts.length === 2 ? offer(parts[1]) : null;
    if (!a || !b) return reply(`Usage: ${usage}\nUse the same currency, positive pack sizes, and g/kg, ml/L or whole pc/pcs.`);
    if (a.per !== b.per) return reply('Compare matching unit types: weight with weight, volume with volume, or pieces with pieces.');
    const x = a.price * b.size;
    const y = b.price * a.size;
    const comparison = x === y ? 'Same unit price.' : `Better value: ${x < y ? 'Offer 1' : 'Offer 2'}.`;
    return reply(`Offer 1: ${rate(a)}\nOffer 2: ${rate(b)}\n${comparison}\nRates shown to 2 decimals; comparison uses exact rates.`);
});
