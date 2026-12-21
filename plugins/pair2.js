const { cmd } = require('../command');
const axios = require('axios');
const { lidToPhone } = require('../lib/functions');

const SERVERS_URL = 'https://husnainxmd.vercel.app/api/servers';

async function getServers() {
    const response = await axios.get(SERVERS_URL, { timeout: 10000 });
    return response.data;
}

// ==================== PAIR2 COMMAND (test version) ====================
// Note: no `react` option and no react helpers on purpose,
// to find out if the "reading 'catch'" error comes from the framework.
cmd({
    pattern: 'pair2',
    alias: ['getpair2'],
    desc: 'Get pairing code for bot (test)',
    category: 'owner',
    use: '.pair2 923306137XXX',
    filename: __filename
}, async (conn, mek, m, { from, args, sender, senderNumber, reply }) => {
    console.log('PAIR2 HANDLER REACHED');

    const sendReact = async (emoji) => {
        try {
            const key = mek?.key || m?.key;
            if (key && conn?.sendMessage) {
                await conn.sendMessage(from, { react: { text: emoji, key } });
            }
        } catch (_) {}
    };

    try {
        await sendReact('⏳');

        let phoneNumber;
        if (args && args[0]) {
            phoneNumber = args[0].trim().replace(/[^0-9]/g, '');
        } else if (sender && sender.includes('@lid')) {
            try {
                const converted = await lidToPhone(conn, sender);
                phoneNumber = converted ? String(converted).replace(/[^0-9]/g, '') : senderNumber;
            } catch (_) {
                phoneNumber = senderNumber;
            }
        } else {
            phoneNumber = senderNumber;
        }

        if (!phoneNumber || phoneNumber.length < 10 || phoneNumber.length > 15) {
            await sendReact('❌');
            return await reply('❌ Please provide a valid phone number without +\nExample: .pair2 9233061XXX');
        }

        const serversData = await getServers();
        const servers = Array.isArray(serversData)
            ? serversData
            : (Array.isArray(serversData?.servers) ? serversData.servers : []);

        if (servers.length === 0) {
            await sendReact('❌');
            return await reply('❌ *No servers available!*');
        }

        const shuffled = [...servers].sort(() => Math.random() - 0.5);
        let pairingCode = null;
        let lastErr = null;

        for (const srv of shuffled.slice(0, 3)) {
            const srvUrl = String(srv.url || '').replace(/\/+$/, '');
            if (!srvUrl) continue;
            try {
                const response = await axios.get(`${srvUrl}/code`, {
                    params: { number: phoneNumber },
                    timeout: 20000
                });
                if (response.data && response.data.code) {
                    pairingCode = response.data.code;
                    break;
                }
            } catch (err) {
                lastErr = err;
            }
        }

        if (!pairingCode) {
            await sendReact('❌');
            if (lastErr?.response) {
                return await reply(`❌ Server error: ${lastErr.response.status}`);
            }
            return await reply('❌ Failed to retrieve pairing code. Please try again later.');
        }

        await sendReact('✅');
        await reply(`> *Nobita-MD PAIRING CODE*\n\n*Your pairing code is:* ${pairingCode}`);
        await reply(String(pairingCode));
    } catch (error) {
        console.error('Pair2 command error:', error);
        await sendReact('❌');
        await reply(`❌ Pair2 error: ${error?.message || error}`);
    }
});
