const { cmd } = require('../command');

const usage = 'Usage: .percentchange <old> <new>\nExample: .percentchange 80 100';
const scale = 1000000n;

function parseValue(input) {
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(input)) return null;
  const [whole, fraction = ''] = input.split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(6, '0'));
}

function formatValue(value) {
  const fraction = String(value % scale).padStart(6, '0').replace(/0+$/, '');
  return `${value / scale}${fraction ? `.${fraction}` : ''}`;
}

cmd({
  pattern: 'percentchange',
  desc: 'Calculate percent increase or decrease from an old value to a new value',
  category: 'utility',
  filename: __filename
}, async (conn, mek, m, { args, reply }) => {
  if (!Array.isArray(args) || args.length !== 2) return reply(usage);
  const oldValue = parseValue(args[0]);
  const newValue = parseValue(args[1]);
  if (oldValue === null || newValue === null) {
    return reply(`Use non-negative numbers with up to 12 whole and 6 decimal digits.\n${usage}`);
  }
  if (oldValue === 0n) return reply('Percent change is undefined when the old value is zero.');
  if (oldValue === newValue) return reply('Percent change: 0% (no change).');

  const increase = newValue > oldValue;
  const delta = increase ? newValue - oldValue : oldValue - newValue;
  const hundredths = (delta * 10000n + oldValue / 2n) / oldValue;
  const percentage = hundredths === 0n
    ? 'less than 0.01%'
    : `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}%`;
  return reply(`Percent change: ${percentage} ${increase ? 'increase' : 'decrease'}\nDifference: ${increase ? '+' : '-'}${formatValue(delta)}`);
});
