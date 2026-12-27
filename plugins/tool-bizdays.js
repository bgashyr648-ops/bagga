const { cmd } = require('../command');
const DAY = 86400000;

function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const date = new Date(`${value}T00:00:00Z`);
    const stamp = date.getTime();
    return Number.isFinite(stamp) && date.toISOString().slice(0, 10) === value ? stamp : NaN;
}

cmd({
    pattern: 'bizdays', category: 'utility',
    desc: 'Count weekdays between two dates (inclusive; no holiday calendar)',
    use: '.bizdays 2026-12-28 2027-01-08', filename: __filename,
}, async (_conn, _mek, _m, { args, reply, userConfig }) => {
    if (!Array.isArray(args) || args.length !== 2) {
        return reply(`Usage: ${userConfig?.PREFIX || '.'}bizdays YYYY-MM-DD YYYY-MM-DD`);
    }
    const [start, end] = args.map(parseDate);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
        return reply('Use valid dates (YYYY-MM-DD), with the start date first.');
    }
    const days = (end - start) / DAY + 1;
    let weekdays = Math.floor(days / 7) * 5;
    const startDay = new Date(start).getUTCDay();
    for (let i = 0; i < days % 7; i++) {
        const day = (startDay + i) % 7;
        if (day >= 1 && day <= 5) weekdays++;
    }
    return reply(`Weekdays: ${weekdays}\nWeekend days: ${days - weekdays}\nBoth dates included. Public holidays are not excluded.`);
});
