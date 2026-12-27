const { cmd } = require('../command');

const MAX_ZONES = 5;
const ABSOLUTE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(Z|([+-])(\d{2}):(\d{2}))$/i;
const ZONE_NAME = /^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/i;

function parseTime(input) {
    const match = ABSOLUTE_TIME.exec(input);
    if (!match) return null;
    const [, ys, ms, ds, hs, mins, , , offsetH, offsetM] = match;
    const [y, m, d, h, minute, oh, om] = [ys, ms, ds, hs, mins, offsetH || '0', offsetM || '0'].map(Number);
    if (y < 1970 || m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || minute > 59 ||
        oh > 14 || om > 59 || (oh === 14 && om !== 0)) return null;
    if (new Date(Date.UTC(y, m - 1, d)).getUTCMonth() !== m - 1) return null;
    const time = new Date(input.toUpperCase());
    return Number.isFinite(time.getTime()) ? time : null;
}

cmd({
    pattern: 'timeconvert',
    desc: 'Convert a dated UTC or offset time to multiple time zones',
    category: 'utility',
    use: '.timeconvert 2026-12-27T15:00Z Asia/Karachi Europe/London',
    filename: __filename,
}, async (conn, mek, m, { args, reply, userConfig }) => {
    const prefix = userConfig?.PREFIX || '.';
    if (!Array.isArray(args) || args.length < 2 || args.length > MAX_ZONES + 1) {
        return reply(`❌ Usage: ${prefix}timeconvert 2026-12-27T15:00Z Asia/Karachi Europe/London (up to ${MAX_ZONES} zones).`);
    }
    const [value, ...zones] = args;
    const time = typeof value === 'string' && value.length <= 22 ? parseTime(value) : null;
    if (!time) return reply('❌ Enter a valid date and time with Z or an offset, e.g. 2026-12-27T20:00+05:00.');

    const lines = [];
    for (const zone of zones) {
        if (typeof zone !== 'string' || zone.length > 64 || !ZONE_NAME.test(zone)) {
            return reply('❌ Use a time-zone name such as Asia/Karachi, Europe/London, or UTC.');
        }
        let formatter;
        try {
            formatter = new Intl.DateTimeFormat('en-GB', {
                timeZone: zone, year: 'numeric', month: 'short', day: '2-digit',
                hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
            });
        } catch (err) {
            if (err instanceof RangeError) return reply('❌ Unknown time zone. Try a name such as Asia/Karachi or Europe/London.');
            throw err;
        }
        lines.push(`${zone}: ${formatter.format(time)}`);
    }
    return reply(`*NOBITA MD · Time Converter*\n${lines.join('\n')}`);
});
