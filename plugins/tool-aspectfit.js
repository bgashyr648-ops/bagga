const { cmd } = require('../command');

const usage = '.aspectfit 4032x3024 1080x1080';

function dimensions(token) {
    const match = /^([1-9]\d{0,5})[x×]([1-9]\d{0,5})$/iu.exec(token);
    return match && [Number(match[1]), Number(match[2])];
}

cmd({
    pattern: 'aspectfit',
    desc: 'Calculate the largest image dimensions that fit without cropping or upscaling.',
    category: 'utility',
    use: usage,
    filename: __filename
}, async (conn, mek, m, { args = [], reply }) => {
    if (args.length !== 2) return reply(`Usage: ${usage}\nEnter original size, then maximum size (width x height as WxH).`);
    const source = dimensions(args[0]);
    const box = dimensions(args[1]);
    if (!source || !box) return reply(`Sizes must be positive whole pixels (1–999999). Example: ${usage}`);
    const [w, h] = source;
    const [maxW, maxH] = box;
    let outW = w;
    let outH = h;
    if (w > maxW || h > maxH) {
        if (maxW * h <= maxH * w) {
            outW = maxW;
            outH = Math.round(h * maxW / w);
        } else {
            outH = maxH;
            outW = Math.round(w * maxH / h);
        }
    }
    if (!outW || !outH) return reply('The box is too small for this aspect ratio. Try a larger maximum size.');
    return reply(`Fit size: ${outW} × ${outH} px\nOriginal: ${w} × ${h} px\nBox: ${maxW} × ${maxH} px\nNo crop or upscale; rounded to whole pixels.`);
});
