const { randomInt } = require('node:crypto');
const { cmd } = require('../command');

const usage = 'Usage: .teamsplit <2-8> | <label>, <label>, ...\nExample: .teamsplit 2 | Red, Blue, Green, Gold';

cmd({
  pattern: 'teamsplit',
  desc: 'Shuffle player labels into balanced random teams',
  category: 'utility',
  filename: __filename
}, async (conn, mek, m, { args, reply }) => {
  if (!Array.isArray(args) || args.length === 0) return reply(usage);
  const input = args.join(' ').trim();
  if (input.length > 1600) return reply('Input is too long. Use up to 40 short labels.');
  const parts = input.split('|');
  if (parts.length !== 2 || !/^[2-8]$/.test(parts[0].trim())) return reply(usage);
  const teamCount = Number(parts[0].trim());
  const labels = parts[1].split(',').map(label => label.trim().normalize('NFC').replace(/ +/g, ' '));
  if (labels.length < teamCount || labels.length > 40) {
    return reply('Use at least one label per team and no more than 40 labels.');
  }
  if (labels.some(label => !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{0,29}$/u.test(label))) {
    return reply('Use comma-separated labels of 1–30 characters, with letters or numbers first. No mentions or empty labels.');
  }
  if (new Set(labels.map(label => label.toLowerCase().normalize('NFC'))).size !== labels.length) {
    return reply('Give each player a different label.');
  }

  for (let i = labels.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [labels[i], labels[j]] = [labels[j], labels[i]];
  }
  const teams = Array.from({ length: teamCount }, () => []);
  labels.forEach((label, i) => teams[i % teamCount].push(label));
  return reply(teams.map((team, i) => `Team ${i + 1} (${team.length}): ${team.join(', ')}`).join('\n'));
});
