const { cmd } = require('../command');

// ═══════ NOBITA-MD AI ═══════

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

const MODEL = 'gemini-2.5-flash';

const API_URL =
`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const SYSTEM = `
You are BAGGA SHER MD AI.
You are the intelligent assistant of Nobita-MD.
Help with knowledge, coding, JavaScript, HTML, CSS,
Python, Node.js, APIs and debugging.
Reply in the user's language.
Support Urdu, Roman Urdu and English.
Give complete code when requested.
Never reveal private information.
`;

async function askAI(question) {
    if (!GEMINI_API_KEY) {
        throw new Error('Please configure your GEMINI_API_KEY in environment variables.');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': GEMINI_API_KEY
            },
            body: JSON.stringify({
                system_instruction: {
                    parts: [{ text: SYSTEM }]
                },
                contents: [{
                    role: 'user',
                    parts: [{ text: question }]
                }],
                generationConfig: {
                    temperature: 0.7,
                    maxOutputTokens: 4096
                }
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data?.error?.message || `API Error ${response.status}`
            );
        }

        const answer = data?.candidates?.[0]?.content?.parts
            ?.map(p => p.text || '')
            .join('')
            .trim();

        if (!answer) {
            throw new Error('No AI response received.');
        }

        return answer;

    } finally {
        clearTimeout(timeout);
    }
}

// ═══════ AI COMMAND ═══════

cmd({
    pattern: 'ai',
    alias: ['ask', 'gemini', 'botai'],
    use: '.ai question',
    desc: 'Chat with Nobita AI',
    category: 'ai',
    react: '🤖',
    filename: __filename
},

async (conn, mek, m, { from, q, reply }) => {
    try {
        if (!q || !q.trim()) {
            return reply(
                '*🤖 NOBITA-MD AI*\n\n' +
                'Usage: .ai Your Question\n\n' +
                'Example: .ai Write JavaScript code'
            );
        }

        const answer = await askAI(q.trim());

        const output =
`╭━━〔 🤖 NOBITA-MD AI 〕━━┈⊷

${answer}

╰━━━━━━━━━━━━━━━━━━┈⊷
⚡ Powered by BAGGA SHER MD AI`;

        const chunks = output.match(/[\s\S]{1,3500}/g) || [output];

        for (const chunk of chunks) {
            await conn.sendMessage(
                from,
                { text: chunk },
                { quoted: mek }
            );
        }

    } catch (e) {
        console.error('[NOBITA AI ERROR]', e);

        reply(
            `❌ AI Error: ${e.name === 'AbortError'
                ? 'Request timed out.'
                : e.message}`
        );
    }
});

module.exports = { askAI };
