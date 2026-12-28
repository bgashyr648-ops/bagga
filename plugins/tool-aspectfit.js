const { cmd } = require('../command');

const usage = 'Use: .aspectfit 1920x1080 800x600 (original size, then max size). Dimensions: 1–100000.';

cmd({
    pattern: 'aspectfit',
    desc: 'Calculate resize dimensions inside a box without cropping or upscaling',
    category: 'utility',
    filename: __filename
}, async (_conn, _mek, _m, { q, reply }) => {
    const input = typeof q === 'string' ? q.trim() : '';
    const match = input.length <= 50 && /^(\d{1,6})\s*[x×]\s*(\d{1,6})\s+(\d{1,6})\s*[x×]\s*(\d{1,6})$/i.exec(input);
    if (!match) return reply(usage);
    const [width, height, maxWidth, maxHeight] = match.slice(1).map(Number);
    if ([width, height, maxWidth, maxHeight].some(n => n < 1 || n > 100000)) return reply(usage);

    let w = width;
    let h = height;
    if (w > maxWidth || h > maxHeight) {
        if (maxWidth * height <= maxHeight * width) {
            w = maxWidth;
            h = Math.round(height * maxWidth / width);
        } else {
            h = maxHeight;
            w = Math.round(width * maxHeight / height);
        }
        if (!w || !h) return reply('Box is too narrow for this aspect ratio at whole-pixel sizes. Try a larger box.');
    }
    return reply(`Fit: ${w} × ${h} px\nOriginal: ${width} × ${height} px\nMax box: ${maxWidth} × ${maxHeight} px\nDimensions only; no file changed.`);
});
