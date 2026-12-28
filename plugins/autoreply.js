// ======================================================
// Nobita-MD — Auto Reply System
// .autoreply on/off  — system on/off (owner only)
// On ho to bot khud jawab deta hai: hi, hello, owner, menu wagera.
// Setting userConfig.AUTO_REPLY me save hoti hai.
// ======================================================
const { cmd } = require('../command');
const config = require('../config');

// ── Jawab wali list ──────────────────────────────────
// Yahan apni marzi ke lafz aur jawab add/remove kar sakte ho.
// Lafz message ke andar kahin bhi ho to jawab mil jayega.
const REPLIES = [
    {
        words: ['hi', 'hello', 'hey', 'hii', 'salam', 'assalamualaikum', 'aoa'],
        reply: '👋 *Hello!* Kaise ho? Menu dekhne ke liye *.menu* likho.'
    },
    {
        words: ['owner', 'malik', 'developer', 'dev'],
        reply: () => `👑 *Owner:* ${config.OWNER_NAME || 'Owner'}\nBot ke owner se rabta karne ke liye *.owner* likho.`
    },
    {
        words: ['menu', 'commands', 'cmd', 'help'],
        reply: '📜 Saari commands dekhne ke liye *.menu* likho.'
    },
    {
        words: ['bot', 'nobita'],
        reply: '🤖 Ji, main hazir hun! *.menu* likho, saari commands mil jayengi.'
    },
    {
        words: ['thanks', 'thank you', 'shukriya', 'jazakallah'],
        reply: '😊 Welcome! Aur kuch chahiye to *.menu* dekho.'
    },
    {
        words: ['bye', 'allah hafiz', 'khuda hafiz'],
        reply: '👋 Allah Hafiz! Phir milenge.'
    },
    {
        words: ['good morning', 'subah bakhair'],
        reply: '🌅 Good Morning! Din acha guzre.'
    },
    {
        words: ['good night', 'shab bakhair'],
        reply: '🌙 Good Night! Shab bakhair.'
    },
    {
        words: ['kaise ho', 'kaisa hai', 'how are you', 'kya hal hai'],
        reply: '😊 Main theek hun, shukriya! Tum sunao, kya chahiye? *.menu* likho.'
    },
    {
        words: ['price', 'premium', 'buy', 'kharidna'],
        reply: '💎 Premium aur price ki maloomat ke liye owner se rabta karo: *.owner*'
    }
];

// Custom jawab userConfig.AUTO_REPLY_CUSTOM me JSON ki surat save hote hain:
// { "hi": "Hello bhai!", "owner": "..." }
function getCustom(userConfig) {
    try {
        const raw = userConfig?.AUTO_REPLY_CUSTOM;
        if (!raw) return {};
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (_) { return {}; }
}

function findReply(text, userConfig) {
    const custom = getCustom(userConfig);
    const cleanText = ' ' + String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ') + ' ';
    for (const [word, answer] of Object.entries(custom)) {
        if (cleanText.includes(' ' + word.toLowerCase() + ' ')) return answer;
    }
    const clean = ' ' + String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ') + ' ';
    for (const item of REPLIES) {
        for (const word of item.words) {
            if (clean.includes(' ' + word + ' ')) {
                return typeof item.reply === 'function' ? item.reply() : item.reply;
            }
        }
    }
    return null;
}

// ── On-body handler: har message par chalta hai ──────
cmd({
    on: "body"
}, async (conn, mek, m, { from, body, isGroup, userConfig }) => {
    try {
        if (userConfig?.AUTO_REPLY !== 'true') return;
        if (mek?.key?.fromMe || m?.key?.fromMe) return;
        if (!from || from === 'status@broadcast' || from.endsWith('@newsletter')) return;

        const text = body || m?.body || m?.text || mek?.message?.conversation ||
            mek?.message?.extendedTextMessage?.text || '';
        if (!text) return;
        // Command wale message par auto reply nahi, wo command khud jawab degi
        const prefix = userConfig?.PREFIX || config.PREFIX || '.';
        if (text.trim().startsWith(prefix)) return;

        const answer = findReply(text, userConfig);
        if (!answer) return;

        await conn.sendMessage(from, { text: answer }, { quoted: mek });
    } catch (e) {
        console.error('[AUTOREPLY]', e?.message || e);
    }
});

// ── .autoreply on/off ────────────────────────────────
cmd({
    pattern: "autoreply",
    alias: ["autorep", "replyauto"],
    use: '.autoreply on/off',
    desc: "Toggle auto reply system",
    category: "settings",
    react: "🤖",
    filename: __filename
},
async (conn, mek, m, { reply, isCreator, args, updateUserConfig, userConfig, sanitizedNumber }) => {
    if (!isCreator) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }

    const current = userConfig.AUTO_REPLY === 'true' ? 'on' : 'off';

    if (!args[0]) {
        return reply(
            `📌 *Usage:* .autoreply on/off\n` +
            `*Current:* ${current}\n\n` +
            `On ho to bot hi, hello, owner, menu jaise lafzon par khud jawab deta hai.`
        );
    }

    const value = args[0].toLowerCase();
    if (value !== 'on' && value !== 'off') {
        return reply('❌ *Please use:* on or off');
    }

    userConfig.AUTO_REPLY = value === 'on' ? 'true' : 'false';
    await updateUserConfig(sanitizedNumber, userConfig);

    return reply(
        value === 'on'
            ? '✅ *Auto Reply ON ho gaya!*\nAb bot hi, hello, owner, menu par khud jawab dega.'
            : '✅ *Auto Reply OFF ho gaya!*\nAb bot khud jawab nahi dega.'
    );
});


// ── .setreply <lafz> <jawab> — apna jawab set karo ───
cmd({
    pattern: "setreply",
    alias: ["addreply", "setautoreply"],
    use: '.setreply hi Hello bhai, kaise ho?',
    desc: "Set custom auto reply for a word",
    category: "settings",
    react: "✏️",
    filename: __filename
},
async (conn, mek, m, { reply, isCreator, args, q, updateUserConfig, userConfig, sanitizedNumber }) => {
    if (!isCreator) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }
    const text = (q || (args || []).join(' ')).trim();
    const spaceAt = text.indexOf(' ');
    if (!text || spaceAt < 1) {
        return reply(
            '📌 *Usage:* .setreply <lafz> <jawab>\n\n' +
            'Example:\n*.setreply hi Hello bhai, kaise ho?*\n' +
            'Phir koi "hi" likhega to bot yahi jawab dega.'
        );
    }
    const word = text.slice(0, spaceAt).toLowerCase();
    const answer = text.slice(spaceAt + 1).trim();

    const custom = getCustom(userConfig);
    custom[word] = answer;
    userConfig.AUTO_REPLY_CUSTOM = JSON.stringify(custom);
    await updateUserConfig(sanitizedNumber, userConfig);

    return reply(`✅ *Custom reply set ho gaya!*\n\n*Lafz:* ${word}\n*Jawab:* ${answer}`);
});

// ── .delreply <lafz> — custom jawab hatao ────────────
cmd({
    pattern: "delreply",
    alias: ["removereply", "delautoreply"],
    use: '.delreply hi',
    desc: "Delete custom auto reply of a word",
    category: "settings",
    react: "🗑️",
    filename: __filename
},
async (conn, mek, m, { reply, isCreator, args, updateUserConfig, userConfig, sanitizedNumber }) => {
    if (!isCreator) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }
    const word = (args[0] || '').toLowerCase();
    if (!word) return reply('📌 *Usage:* .delreply hi');

    const custom = getCustom(userConfig);
    if (!custom[word]) return reply(`❌ *${word}* ka koi custom reply set nahi hai.`);

    delete custom[word];
    userConfig.AUTO_REPLY_CUSTOM = JSON.stringify(custom);
    await updateUserConfig(sanitizedNumber, userConfig);

    return reply(`✅ *${word}* ka custom reply hata diya. Ab default jawab chalega.`);
});

// ── .listreply — saare custom jawab dekho ────────────
cmd({
    pattern: "listreply",
    alias: ["replylist", "customreply"],
    use: '.listreply',
    desc: "List custom auto replies",
    category: "settings",
    react: "📋",
    filename: __filename
},
async (conn, mek, m, { reply, isCreator, userConfig }) => {
    if (!isCreator) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }
    const custom = getCustom(userConfig);
    const words = Object.keys(custom);
    if (!words.length) {
        return reply('📋 Koi custom reply set nahi hai.\n\nSet karne ke liye:\n*.setreply hi Hello bhai!*');
    }
    let text = '╭━━━❰ *📋 CUSTOM REPLIES* ❱━━━╮\n┃\n';
    words.forEach((word, i) => {
        text += `┃ ${i + 1}. *${word}* → ${custom[word]}\n`;
    });
    text += '┃\n┃ 💡 *.delreply hi* — jawab hatao\n';
    text += '╰━━━━━━━━━━━━━━━━━━━━━━╯';
    return reply(text);
});
