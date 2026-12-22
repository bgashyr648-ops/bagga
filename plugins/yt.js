// plugins/video.js - CommonJS Version
const config = require('../config');
const { cmd } = require('../command');
const axios = require('axios');
const yts = require('yt-search');

const VIDEO_API = 'https://ytapi-download.vercel.app';
const AUDIO_API = 'https://api.azbry.com/api/download/ytplay2';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MAX_MEDIA_SIZE = 95 * 1024 * 1024;   // video / audio
const MAX_DOC_SIZE = 200 * 1024 * 1024;    // document

const AXIOS_HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*'
};

// ==================== HELPERS ====================

function normalizeYouTubeUrl(url) {
    const match = url.match(
        /(?:youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/.*[?&]v=)([a-zA-Z0-9_-]{11})/
    );

    return match
        ? `https://youtube.com/watch?v=${match[1]}`
        : null;
}

function safeFileName(name) {
    return String(name || 'file')
        .replace(/[\\/:*?"<>|]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100) || 'file';
}

// Search with yt-search (or resolve a direct YouTube link)
async function resolveVideo(input) {
    const normalizedUrl = normalizeYouTubeUrl(input);

    if (normalizedUrl) {
        const videoId = normalizedUrl.split('v=')[1];
        try {
            const info = await yts({ videoId });
            if (info?.title) return { ...info, url: normalizedUrl };
        } catch { }

        return {
            url: normalizedUrl,
            title: 'YouTube Video',
            timestamp: 'N/A',
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
        };
    }

    const searchResults = await yts(input);
    return searchResults?.videos?.[0] || null;
}

// Job banne ke baad file tayyar honay ka wait
async function waitReady(link) {
    const deadline = Date.now() + 3 * 60 * 1000;

    while (Date.now() < deadline) {
        try {
            const res = await axios.head(link, {
                headers: AXIOS_HEADERS,
                timeout: 20000,
                validateStatus: () => true
            });
            if (res.status === 200 && /video|octet-stream/i.test(res.headers['content-type'] || '')) return;
        } catch { }
        await sleep(2000);
    }

    throw new Error('File is still processing');
}

// VIDEO 360p: POST /api/download -> final_url
async function fetchVideoData(url) {
    let lastError;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const { data } = await axios.post(
                `${VIDEO_API}/api/download`,
                { url, profileId: 'video-360' },
                { timeout: 120000, headers: AXIOS_HEADERS }
            );

            if (data?.error || !/^https?:/.test(data?.final_url || '')) {
                throw new Error(data?.error?.message || data?.error || 'API: download URL not found');
            }

            await waitReady(data.final_url);

            return { download_url: data.final_url, title: data.title || null };
        } catch (error) {
            lastError = error;
            if (error.response?.status === 404) break;
            if (attempt < 3) await sleep(3000);
        }
    }

    throw lastError;
}

// AUDIO: GET /api/download/ytplay2?q= -> result.download
async function fetchAudioData(query) {
    const { data } = await axios.get(AUDIO_API, {
        params: { q: query },
        timeout: 120000,
        headers: AXIOS_HEADERS
    });

    if (!data?.status || !data?.result?.download) {
        throw new Error('API: download URL not found');
    }

    return { download_url: data.result.download, title: data.result.title || null };
}

// Bot downloads the file itself, then sends the buffer
async function downloadBuffer(fileUrl, limit) {
    const response = await axios.get(fileUrl, {
        responseType: 'arraybuffer',
        timeout: 300000,
        headers: AXIOS_HEADERS,
        maxContentLength: limit,
        maxBodyLength: limit
    });

    const buffer = Buffer.from(response.data);

    if (!buffer.length) throw new Error('Empty file');
    if (buffer.length > limit) throw new Error('File too large');

    return buffer;
}

// ==================== COMMAND FACTORY ====================

function registerCommand({ pattern, alias = [], desc, title, example, send }) {
    // send: 'video' | 'document' | 'audio'
    const mode = send === 'audio' ? 'audio' : 'video';
    const limit = send === 'document' ? MAX_DOC_SIZE : MAX_MEDIA_SIZE;

    cmd({
        pattern,
        alias,
        desc,
        category: 'download',
        react: '🔁',
        use: `.${pattern} ${example}`,
        filename: __filename
    }, async (conn, mek, m, { from, text, reply, userConfig }) => {
        try {
            if (!text) {
                return reply(
                    `❌ Please provide name or YouTube link\nExample: .${pattern} ${example}`
                );
            }

            await conn.sendMessage(from, {
                react: { text: '🔍', key: m.key }
            });

            const query = text.trim();
            const ytdata = await resolveVideo(query);

            if (!ytdata) {
                return reply('❌ No result found!');
            }

            const DESCRIPTION =
                userConfig?.DESCRIPTION || config.DESCRIPTION || '';

            const caption = `*╭─❍══ ⃟ ⃟ ⃟   Nobita-MD   ⃟ ⃟ ⃟══⊷❍*

┇◆╭┉┉┉┉┉┉┉┉┉┉━┈⊷
┇◆┋${title}
┇◆┋
┇◆┋🎵 Title: ${ytdata.title}
┇◆┋⏱️ Duration: ${ytdata.timestamp || 'N/A'}
┇◆┋👀 Views: ${ytdata.views?.toLocaleString() || 'N/A'}
┇◆┋📺 Author: ${ytdata.author?.name || 'Unknown'}
┇◆┋📥 Status: Downloading...
┇◆╰┉┉┉┉┉┉┉┉┉┉┉┉┉━┈⊷
╰═══════════════════⍟

> © ᴘᴏᴡᴇʀᴇᴅ ʙʏ NobitaMD

${DESCRIPTION}`;

            const thumb = ytdata.thumbnail || ytdata.image;

            if (thumb) {
                await conn.sendMessage(from, {
                    image: { url: thumb },
                    caption
                }, { quoted: mek });
            } else {
                await reply(caption);
            }

            await conn.sendMessage(from, {
                react: { text: '⏳', key: m.key }
            });

            let dlData;

            try {
                // link diya ho to audio API ko title bhejte hain, warna user ka likha naam
                dlData = mode === 'video'
                    ? await fetchVideoData(ytdata.url)
                    : await fetchAudioData(normalizeYouTubeUrl(query) ? ytdata.title : query);
            } catch (error) {
                console.log(`[${pattern.toUpperCase()}] API FAILED:`, error?.response?.data || error?.message || error);
                return reply('❌ Download source is currently unavailable. Please try again.');
            }

            let fileBuffer;

            try {
                fileBuffer = await downloadBuffer(dlData.download_url, limit);
            } catch (err) {
                console.log(`[${pattern.toUpperCase()}] DOWNLOAD ERROR:`, err?.message || err);

                if (/large|size|maxContentLength|maxBodyLength/i.test(err?.message || '')) {
                    return reply('📦 File is too large to send on WhatsApp.');
                }

                return reply('❌ Download failed. The download link may have expired.');
            }

            const finalTitle = dlData.title || ytdata.title;
            const fileName = safeFileName(finalTitle);

            if (send === 'video') {
                await conn.sendMessage(from, {
                    video: fileBuffer,
                    mimetype: 'video/mp4',
                    caption: `🎬 *${finalTitle}*`
                }, { quoted: mek });
            } else if (send === 'document') {
                await conn.sendMessage(from, {
                    document: fileBuffer,
                    mimetype: 'video/mp4',
                    fileName: `${fileName}.mp4`,
                    caption: `🎬 *${finalTitle}*`
                }, { quoted: mek });
            } else {
                await conn.sendMessage(from, {
                    audio: fileBuffer,
                    mimetype: 'audio/mpeg',
                    fileName: `${fileName}.mp3`,
                    ptt: false
                }, { quoted: mek });
            }

            await conn.sendMessage(from, {
                react: { text: '✅', key: m.key }
            });

        } catch (error) {
            console.error(
                `❌ ${pattern.toUpperCase()} COMMAND ERROR:`,
                error.response?.data || error.message
            );

            await conn.sendMessage(from, {
                react: { text: '❌', key: m.key }
            });

            await reply('⚠️ Something went wrong!');
        }
    });
}

// ==================== COMMANDS ====================

registerCommand({
    pattern: 'video',
    alias: ['ytmp4', 'vdl'],
    desc: 'Download YouTube video',
    title: '🎬 𝐕𝐈𝐃𝐄𝐎 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑',
    example: '<video name or YouTube URL>',
    send: 'video'
});

registerCommand({
    pattern: 'pakdrama',
    alias: [],
    desc: 'Download Pakistani drama as document',
    title: '🎭 𝐏𝐀𝐊 𝐃𝐑𝐀𝐌𝐀 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑',
    example: '<drama name>',
    send: 'document'
});

registerCommand({
    pattern: 'moviedl',
    alias: [],
    desc: 'Download movie as document',
    title: '🍿 𝐌𝐎𝐕𝐈𝐄 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑',
    example: '<movie name>',
    send: 'document'
});

registerCommand({
    pattern: 'moviebox2',
    alias: [],
    desc: 'Download movie (MovieBox 2) as document',
    title: '🎞️ 𝐌𝐎𝐕𝐈𝐄𝐁𝐎𝐗 𝟐',
    example: '<movie name>',
    send: 'document'
});

registerCommand({
    pattern: 'play',
    alias: [],
    desc: 'Play YouTube song as audio',
    title: '🎧 𝐏𝐋𝐀𝐘',
    example: '<song name or YouTube URL>',
    send: 'audio'
});

registerCommand({
    pattern: 'song',
    alias: [],
    desc: 'Download YouTube song as audio',
    title: '🎵 𝐒𝐎𝐍𝐆 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑',
    example: '<song name or YouTube URL>',
    send: 'audio'
});

registerCommand({
    pattern: 'audio',
    alias: [],
    desc: 'Download YouTube audio',
    title: '🔊 𝐀𝐔𝐃𝐈𝐎 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑',
    example: '<song name or YouTube URL>',
    send: 'audio'
});
