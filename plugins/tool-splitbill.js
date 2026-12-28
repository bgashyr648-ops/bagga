const { cmd } = require('../command');

const usage = 'Use: .splitbill 1000 3 (total, then people). Up to 2 decimals; 2–100 people.';
const money = cents => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const share = (count, cents) => `${count} ${count === 1 ? 'person pays' : 'people pay'} ${money(cents)} each`;

cmd({
    pattern: 'splitbill',
    desc: 'Split a total evenly without losing the smallest currency units',
    category: 'utility',
    filename: __filename
}, async (_conn, _mek, _m, { q, reply }) => {
    const input = typeof q === 'string' ? q.trim() : '';
    const match = input.length <= 40 && /^(\d{1,9})(?:\.(\d{1,2}))?\s+(\d{1,3})$/.exec(input);
    if (!match) return reply(usage);
    const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
    const people = Number(match[3]);
    if (cents < 1 || people < 2 || people > 100) return reply(usage);

    const base = Math.floor(cents / people);
    const extra = cents % people;
    const breakdown = extra ? `${share(extra, base + 1)}\n${share(people - extra, base)}` : share(people, base);
    return reply(`Total: ${money(cents)}\n${breakdown}`);
});
