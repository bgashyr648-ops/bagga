const { cmd } = require('../command');

const usage = 'Use: .fuelcost 240 12 260 (total km, km/L, price per litre). Enter positive numbers up to 1,000,000 with at most 2 decimal places, without commas.';

cmd({
    pattern: 'fuelcost',
    desc: 'Estimate trip fuel use and cost from distance, mileage and fuel price',
    category: 'utility',
    filename: __filename
}, async (_conn, _mek, _m, { q, reply }) => {
    const input = typeof q === 'string' && q.length <= 80 ? q.trim().split(/\s+/) : [];
    if (input.length !== 3 || input.some(part => !/^\d{1,7}(?:\.\d{1,2})?$/.test(part))) return reply(usage);
    const [km, mileage, price] = input.map(Number);
    if ([km, mileage, price].some(n => n <= 0 || n > 1000000)) return reply(usage);
    const fuel = km / mileage;
    const cost = fuel * price;
    const display = number => number < 0.005 ? '<0.01' : number.toFixed(2);
    return reply(`Estimated fuel: ${display(fuel)} L\nEstimated cost: ${display(cost)} (same currency as fuel price)\nActual use can vary.`);
});
