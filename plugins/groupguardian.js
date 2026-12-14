const config = require('../config');
const { cmd } = require('../command');

function userJid(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,20})(?::\d{1,6})?@(s\.whatsapp\.net|lid)$/.exec(value);
  return match ? `${match[1]}@${match[2]}` : null;
}

function participantIds(participant) {
  return [participant?.id, participant?.lid, participant?.phoneNumber]
    .map(userJid).filter(Boolean);
}

function findParticipant(participants, ids) {
  return participants.find(member => participantIds(member).some(id => ids.includes(id)));
}

function isAdmin(member) {
  return member?.admin === 'admin' || member?.admin === 'superadmin' ||
    member?.isAdmin === true || member?.isSuperAdmin === true;
}

function setting(settings, keys) {
  for (const source of [settings, config.DEFAULT_SETTINGS, config]) {
    for (const key of keys) {
      const value = source?.[key];
      if (value !== null && value !== undefined && String(value).trim() !== '') {
        return String(value).trim().toLowerCase();
      }
    }
  }
  return null;
}

function label(value, modes = {}) {
  if (value === null) return 'Not configured';
  if (['off', 'false', '0', 'disabled'].includes(value)) return 'Off';
  if (Object.hasOwn(modes, value)) return modes[value];
  if (['on', 'true', '1', 'enabled'].includes(value)) return 'On';
  return 'Unrecognized setting';
}

cmd({
  pattern: 'groupguardian',
  desc: 'Privately check group permissions and moderation settings',
  category: 'group',
  use: '.groupguardian',
  filename: __filename
}, async (conn, mek, _m, { from, isGroup, userConfig, reply }) => {
  if (!isGroup || typeof from !== 'string' || !/^[\d-]+@g\.us$/.test(from)) {
    return reply('Use .groupguardian inside a WhatsApp group.');
  }

  const key = mek?.key;
  const botIds = [conn.user?.id, conn.user?.lid, conn.user?.phoneNumber]
    .map(userJid).filter(Boolean);
  const requestIds = key?.fromMe === true ? botIds :
    [key?.participant, key?.participantAlt].map(userJid).filter(Boolean);
  if (key?.remoteJid !== from || !requestIds.length) {
    return reply('Could not verify the requester. No report was sent.');
  }

  try {
    const metadata = await conn.groupMetadata(from);
    if (!Array.isArray(metadata?.participants) || (metadata.id && metadata.id !== from)) {
      return reply('Could not verify group membership. No report was sent.');
    }

    const requester = findParticipant(metadata.participants, requestIds);
    if (!isAdmin(requester)) return reply('Only verified group admins can request this report.');
    const recipient = requestIds.find(id => participantIds(requester).includes(id));
    const bot = findParticipant(metadata.participants, botIds);
    const botStatus = !bot ? 'Could not verify' : isAdmin(bot) ? 'Admin' : 'Not an admin';
    const settings = conn.userConfig || userConfig || {};
    const antiLink = label(setting(settings, ['ANTI_LINK']), {
      true: 'On (delete and remove)', kick: 'On (delete and remove)',
      warn: 'On (warn)', delete: 'On (delete only)'
    });
    const spam = setting(settings, ['ANTI_SPAM', 'ANTISPAM', 'ANTI_SPAM_ENABLED']);
    const antiSpam = spam === null ? 'Not configured' : `${label(spam, { warn: 'Warn', delete: 'Delete', kick: 'Remove' })} (setting only; enforcement not verified)`;
    const welcome = label(setting(settings, ['WELCOME']));
    const text = [
      'Group Guardian — private report',
      'Your group role: Admin',
      `Bot group role: ${botStatus}`,
      `Anti-link: ${antiLink}`,
      `Anti-spam: ${antiSpam}`,
      `Welcome: ${welcome}`,
      'Settings are reported as configured. No settings were changed.'
    ].join('\n');

    // Do not quote a group message into the DM or fall back to the group on failure.
    await conn.sendMessage(recipient, { text });
  } catch {
    return reply('Unable to send the private report. No settings were changed.');
  }
});
