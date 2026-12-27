const { cmd } = require('../command');

const MAX_TEXT_LENGTH = 5000;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

cmd({
    pattern: 'textcount',
    desc: 'Count words, characters and lines in typed or replied text',
    category: 'utility',
    use: '.textcount <text> or reply to a text message',
    filename: __filename,
}, async (conn, mek, m, context) => {
    const { body, quoted, q, reply, userConfig } = context;
    const prefix = userConfig?.PREFIX || '.';
    const afterPrefix = typeof body === 'string' && body.startsWith(prefix) ? body.slice(prefix.length) : '';
    const inline = /^textcount(?:[ \t]+([\s\S]*))?$/i.exec(afterPrefix);
    const typed = inline ? inline[1] : q;
    const input = (typeof typed === 'string' && /\S/.test(typed) && typed) ||
        quoted?.conversation || quoted?.extendedTextMessage?.text;

    if (typeof input !== 'string' || !input.trim()) {
        return reply(`❌ Usage: ${prefix}textcount <text> or reply to a text message.`);
    }
    if (input.length > MAX_TEXT_LENGTH) {
        return reply(`❌ Text is too long. Send no more than ${MAX_TEXT_LENGTH} UTF-16 units.`);
    }

    const text = input.trim().replace(/\r\n?/g, '\n');
    let characters = 0;
    let wordCount = 0;
    for (const _ of graphemes.segment(text)) characters++;
    for (const part of words.segment(text)) if (part.isWordLike) wordCount++;
    return reply(`*NOBITA MD · Text Count*\nWords: ${wordCount}\nCharacters: ${characters}\nLines: ${text.split('\n').length}`);
});
