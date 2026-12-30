'use strict';

const { cmd } = require('../command');

function parseDate(text) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date.getTime();
}

cmd({
    pattern: 'daycount',
    desc: 'Count calendar days between two dates',
    category: 'utility',
    filename: __filename
}, async (conn, mek, m, { q, reply }) => {
    const parts = typeof q === 'string' ? q.trim().split(/\s+/) : [];
    if (parts.length !== 2) return reply('Usage: .daycount YYYY-MM-DD YYYY-MM-DD\nExample: .daycount 2026-12-30 2027-01-15');
    const start = parseDate(parts[0]);
    const end = parseDate(parts[1]);
    if (start === null || end === null) return reply('Invalid date. Use real dates in YYYY-MM-DD format (1900–9999).');
    if (end < start) return reply('The second date must be on or after the first date.');
    const days = (end - start) / 86400000;
    return reply(`Dates: ${parts[0]} to ${parts[1]}\nDays between: ${days}\nIncluding both dates: ${days + 1}`);
});
