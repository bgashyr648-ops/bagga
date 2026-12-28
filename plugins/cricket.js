// ======================================================
// Nobita-MD — Live Cricket Scores
// .cricket          live scores
// .crecent          recent results
// .cupcoming        upcoming matches
// .csearch Pakistan team ke matches
// Koi API key nahi chahiye, ESPNcricinfo live feed se aata hai.
// ======================================================
const { cmd } = require('../command');
const axios = require('axios');

let cache = { at: 0, items: [] };

function decodeEntities(s) {
    return String(s || '')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
        .replace(/\s+/g, ' ').trim();
}

async function fetchScores() {
    if (Date.now() - cache.at < 60000 && cache.items.length) return cache.items;
    const { data } = await axios.get('https://static.cricinfo.com/rss/livescores.xml', {
        timeout: 15000,
        headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const items = [];
    const re = /<item>\s*<title>([\s\S]*?)<\/title>\s*<link>([\s\S]*?)<\/link>/g;
    let m;
    while ((m = re.exec(String(data))) !== null) {
        items.push({ title: decodeEntities(m[1]), link: decodeEntities(m[2]) });
    }
    if (items.length) cache = { at: Date.now(), items };
    return items;
}

// Feed ke title se match ki halat pehchano:
// live = score chal raha hai (* nishan ya score mojood, result nahi)
// recent = "won by" / "drawn" / "tied" wala result
// upcoming = sirf "Team v Team", abhi score shuru nahi
function classify(title) {
    const t = title.toLowerCase();
    if (/won by|drawn|tied|no result|abandoned|match tied/.test(t)) return 'recent';
    if (/\d+\/\d+|\d+ &|\*/.test(title)) return 'live';
    return 'upcoming';
}

function box(title, list, footer) {
    let text = `╭━━━❰ *🏏 ${title}* ❱━━━╮\n┃\n`;
    list.slice(0, 10).forEach((item, i) => {
        text += `┃ ${i + 1}. ${item.title}\n`;
    });
    if (footer) text += `┃\n┃ 💡 ${footer}\n`;
    text += `╰━━━━━━━━━━━━━━━━━━━━━━╯`;
    return text;
}

async function show(reply, kind, heading, emptyMsg) {
    try {
        const items = await fetchScores();
        const list = items.filter(i => classify(i.title) === kind);
        if (!list.length) return reply(emptyMsg);
        return reply(box(heading, list, '*.csearch Pakistan* — one team only'));
    } catch (err) {
        console.error('[cricket]', err?.message || err);
        return reply('❌ Could not fetch cricket scores right now. Try again in a minute.');
    }
}

cmd({
    pattern: "cricket",
    alias: ["circket", "livescore", "cricscore", "clive"],
    use: '.cricket',
    desc: "Live cricket scores",
    category: "search",
    react: "🏏",
    filename: __filename
},
async (conn, mek, m, { reply }) => {
    return show(reply, 'live', 'LIVE CRICKET SCORES',
        '🏏 No live matches right now. Try *.cupcoming* for upcoming matches.');
});

cmd({
    pattern: "crecent",
    alias: ["crescent", "cresult", "cresults"],
    use: '.crecent',
    desc: "Recent cricket results",
    category: "search",
    react: "🏏",
    filename: __filename
},
async (conn, mek, m, { reply }) => {
    return show(reply, 'recent', 'RECENT RESULTS',
        '🏏 No recent results in the feed right now. Try *.cricket* for live scores.');
});

cmd({
    pattern: "cupcoming",
    alias: ["cfixture", "cfixtures", "cnext"],
    use: '.cupcoming',
    desc: "Upcoming cricket matches",
    category: "search",
    react: "🏏",
    filename: __filename
},
async (conn, mek, m, { reply }) => {
    return show(reply, 'upcoming', 'UPCOMING MATCHES',
        '🏏 No upcoming matches in the feed right now. Try *.cricket* for live scores.');
});

cmd({
    pattern: "csearch",
    alias: ["cteam", "cmatch"],
    use: '.csearch Pakistan',
    desc: "Search cricket matches by team — .csearch Pakistan",
    category: "search",
    react: "🏏",
    filename: __filename
},
async (conn, mek, m, { args, reply }) => {
    try {
        const query = (args || []).join(' ').trim().toLowerCase();
        if (!query) {
            return reply('🏏 Team ka naam likho.\n\nExample: *.csearch Pakistan*');
        }
        const items = await fetchScores();
        const list = items.filter(i => i.title.toLowerCase().includes(query));
        if (!list.length) {
            return reply(
                `🏏 No match found for *${query}* right now.\n\n` +
                `Type *.cricket* to see all live matches.`
            );
        }
        return reply(box(`MATCHES — ${query.toUpperCase()}`, list, '*.cricket* — all live scores'));
    } catch (err) {
        console.error('[csearch]', err?.message || err);
        return reply('❌ Could not fetch cricket scores right now. Try again in a minute.');
    }
});
