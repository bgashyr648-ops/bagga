'use strict';

const { cmd } = require('../command');

function parseHundredths(value) {
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function formatAmount(hundredths) {
    return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

cmd({
    pattern: 'discount',
    desc: 'Calculate sale price after a percentage discount',
    category: 'utility',
    filename: __filename
}, async (conn, mek, m, { q, reply }) => {
    const parts = typeof q === 'string' ? q.trim().split(/\s+/) : [];
    if (parts.length !== 2) return reply('Usage: .discount <price> <percentage>\nExample: .discount 2500 15');
    const price = parseHundredths(parts[0]);
    const rate = parseHundredths(parts[1]);
    if (price === null || price > 100000000000n || rate === null || rate > 10000n) {
        return reply('Use a price from 0 to 1,000,000,000 and a discount from 0 to 100, with up to 2 decimal places.');
    }
    const saving = (price * rate + 5000n) / 10000n;
    const finalPrice = price - saving;
    return reply(`Original: ${formatAmount(price)}\nDiscount: ${formatAmount(rate)}%\nYou save: ${formatAmount(saving)}\nFinal price: ${formatAmount(finalPrice)}`);
});
