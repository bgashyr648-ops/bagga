const { cmd } = require('../command');

const usage = 'Use: .uploadeta 500 10 (file size in MB, upload speed in Mbps). Enter positive numbers up to 1,000,000 with at most 2 decimal places, without commas.';

cmd({
    pattern: 'uploadeta',
    desc: 'Estimate upload time from file size in MB and upload speed in Mbps',
    category: 'utility',
    filename: __filename
}, async (_conn, _mek, _m, { q, reply }) => {
    const input = typeof q === 'string' && q.length <= 80 ? q.trim().split(/\s+/) : [];
    if (input.length !== 2 || input.some(part => !/^\d{1,7}(?:\.\d{1,2})?$/.test(part))) return reply(usage);
    const [size, speed] = input.map(Number);
    if ([size, speed].some(n => n <= 0 || n > 1000000)) return reply(usage);
    const seconds = Math.ceil(size * 8 / speed);
    const units = [[Math.floor(seconds / 86400), 'd'], [Math.floor(seconds / 3600) % 24, 'h'], [Math.floor(seconds / 60) % 60, 'm'], [seconds % 60, 's']];
    const eta = units.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join(' ');
    return reply(`Estimated upload time: ${eta}\n${size} MB at ${speed} Mbps (steady speed; overhead not included).`);
});
