import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
import { cmd } from '../command.js';
const bandah = cmd;
import { generateWAMessageFromContent, proto } from '@whiskeysockets/baileys';

bandah({
  pattern: "paymentmsg",
  alias: ["paymsg", "gcpayment", "payment"],
  desc: "Send strong Payment Request message in group",
  category: "group",
  react: "💸",
  filename: __filename
}, async (conn, mek, m, { q, reply, isCreator }) => {
  try {
    if (!isCreator) return reply("Only Owner Can Use This");

    const isGroup = m.isGroup || m.chat.endsWith('@g.us');
    const query = (q || "").trim();

    let groupJid = null;
    let amount = 500;          // default amount (USD)
    let note = "Payment Request";

    // ==================== GROUP KE ANDAR ====================
    if (isGroup) {
      // .paymentmsg
      // .paymentmsg Hello Guys
      // .paymentmsg 99777
      // .paymentmsg 99777 | Hello Guys

      if (query) {
        if (query.includes("|")) {
          const [amountPart, ...noteParts] = query.split("|");
          const amountStr = amountPart.trim().replace(/[^0-9]/g, "");
          if (amountStr) amount = Number(amountStr);
          note = noteParts.join("|").trim() || note;
        } else if (/^\d+$/.test(query.trim())) {
          amount = Number(query.trim());
        } else {
          note = query;
        }
      }

      groupJid = m.chat;
    }

    // ==================== PRIVATE CHAT ====================
    else {
      if (!query) {
        return reply(
`❌ *Usage (Private Chat):*

.paymentmsg <group link> 
.paymentmsg <group link> Hello Guys
.paymentmsg <group link> 99777
.paymentmsg <group link> 99777 | Hello Guys

*Example:*
.paymentmsg https://chat.whatsapp.com/JHgjHqF69s3DeMBkvpWlL Hello Guys`
        );
      }

      const parts = query.split(/\s+/);
      let target = parts[0];
      let remaining = parts.slice(1).join(" ").trim();

      if (remaining.includes("|")) {
        const [amountPart, ...noteParts] = remaining.split("|");
        const amountStr = amountPart.trim().replace(/[^0-9]/g, "");
        if (amountStr) amount = Number(amountStr);
        note = noteParts.join("|").trim() || note;
      } else if (remaining) {
        const firstWord = remaining.split(/\s+/)[0];
        if (/^\d+$/.test(firstWord)) {
          amount = Number(firstWord);
          note = remaining.replace(firstWord, "").trim() || note;
        } else {
          note = remaining;
        }
      }

      // Group resolve (NO join, sirf invite info se JID nikalta hai)
      if (target.includes("chat.whatsapp.com/")) {
        const codeMatch = target.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/);
        if (!codeMatch) return reply("❌ Invalid group invite link.");

        try {
          const info = await conn.groupGetInviteInfo(codeMatch[1]);
          groupJid = info.id;
        } catch (err) {
          return reply(`❌ Group info nahi mili:\n${err.message || err}`);
        }
      }
      else if (target.includes("@g.us")) {
        groupJid = target;
      }
      else if (/^[A-Za-z0-9]{15,}$/.test(target)) {
        try {
          const info = await conn.groupGetInviteInfo(target);
          groupJid = info.id;
        } catch (err) {
          return reply(`❌ Group info nahi mili:\n${err.message || err}`);
        }
      } else {
        return reply("❌ Sahi group link do.");
      }
    }

    if (!groupJid) return reply("❌ Group nahi mila.");

    // ==================== SEND PAYMENT ====================
    await conn.sendMessage(m.chat, { react: { text: "⏳", key: mek.key } }).catch(() => {});

    const msg = generateWAMessageFromContent(groupJid, proto.Message.fromObject({
      requestPaymentMessage: {
        currencyCodeIso4217: 'USD',
        amount1000: amount * 1000,
        requestFrom: '0@s.whatsapp.net',
        noteMessage: {
          extendedTextMessage: {
            text: note
          }
        },
        expiryTimestamp: 0,
        amount: {
          value: amount * 1000,
          offset: 1000,
          currencyCode: 'USD'
        }
      }
    }), {
      userJid: conn.user.id
    });

    await conn.relayMessage(groupJid, msg.message, {
      messageId: msg.key.id
    });

    await conn.sendMessage(m.chat, { react: { text: "✅", key: mek.key } }).catch(() => {});

  } catch (err) {
    console.error("[paymentmsg] Error:", err);
    reply(`❌ Error: ${err.message || "Failed"}`);
  }
});

export default bandah;
