const { cmd } = require("../command");
const config = require("../config");
const { downloadContentFromMessage, getContentType } = require("@whiskeysockets/baileys");
const { loadMessage } = require("../lib/store");

// Store me save hue message se view once media nikalo (url + directPath + mediaKey)
// Stored message me viewOnceMessage / viewOnceMessageV2 wrapper waise hi rehta hai
// jaisa WhatsApp ne bheja tha, kyunki saveMessage sms() unwrap se pehle hota hai.
function extractViewOnceMedia(webMsg) {
  const msg = webMsg && webMsg.message ? webMsg.message : null;
  if (!msg) return null;
  let inner = null;
  if (msg.viewOnceMessage && msg.viewOnceMessage.message) {
    inner = msg.viewOnceMessage.message;
  } else if (msg.viewOnceMessageV2 && msg.viewOnceMessageV2.message) {
    inner = msg.viewOnceMessageV2.message;
  } else if (msg.ephemeralMessage && msg.ephemeralMessage.message) {
    const eph = msg.ephemeralMessage.message;
    if (eph.viewOnceMessage && eph.viewOnceMessage.message) inner = eph.viewOnceMessage.message;
    else if (eph.viewOnceMessageV2 && eph.viewOnceMessageV2.message) inner = eph.viewOnceMessageV2.message;
  }
  if (!inner) return null;
  const type = getContentType(inner);
  if (type !== "imageMessage" && type !== "videoMessage" && type !== "audioMessage") return null;
  const media = inner[type];
  if (!media || (!media.url && !media.directPath)) return null;
  return { type, media };
}

async function downloadViewOnceBuffer(type, media) {
  const stream = await downloadContentFromMessage(media, type.replace("Message", ""));
  let buffer = Buffer.from([]);
  for await (const chunk of stream) {
    buffer = Buffer.concat([buffer, chunk]);
  }
  return buffer;
}

function buildViewOnceContent(type, buffer, media, originalCaption, DESCRIPTION) {
  switch (type) {
    case "imageMessage":
      return {
        image: buffer,
        caption: originalCaption ? `${originalCaption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`,
        mimetype: media.mimetype || "image/jpeg"
      };
    case "videoMessage":
      return {
        video: buffer,
        caption: originalCaption ? `${originalCaption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`,
        mimetype: media.mimetype || "video/mp4"
      };
    case "audioMessage":
      return {
        audio: buffer,
        mimetype: media.mimetype || "audio/mp4",
        ptt: media.ptt || false
      };
    default:
      return null;
  }
}

cmd({
  pattern: "vv",
  alias: ["viewonce", 'retrive'],
  react: '🐳',
  desc: "Owner Only - retrieve view once message from store back to user",
  category: "owner",
  filename: __filename
}, async (client, message, match, { from, isCreator, userConfig, args }) => {
  try {
    if (!isCreator) {
      return await client.sendMessage(from, {
        text: "*📛 This is an owner command.*"
      }, { quoted: message });
    }

    // Target key: reply ki hui view once message ka id, ya .vv <message-id>
    let targetId = "";
    if (match && match.quoted && match.quoted.id) targetId = match.quoted.id;
    else if (args && args[0]) targetId = String(args[0]).trim();

    if (!targetId) {
      return await client.sendMessage(from, {
        text: "*🍁 Please reply to a view once message!*\nYa `.vv <message-id>` likhein."
      }, { quoted: message });
    }

    const DESCRIPTION = userConfig?.DESCRIPTION || config.DESCRIPTION;
    const options = { quoted: message };

    // 1) Pehle store se recover karo: key -> stored message -> url + directPath -> download
    try {
      const stored = await loadMessage(targetId);
      const found = stored ? extractViewOnceMedia(stored.message) : null;
      if (found) {
        const buffer = await downloadViewOnceBuffer(found.type, found.media);
        const messageContent = buildViewOnceContent(
          found.type, buffer, found.media, found.media.caption || "", DESCRIPTION
        );
        if (messageContent) {
          return await client.sendMessage(from, messageContent, options);
        }
      }
    } catch (e) {
      console.error("vv store Error:", e);
    }

    // 2) Fallback: quoted message se direct download (store saaf ho gaya ho to)
    if (match && match.quoted && typeof match.quoted.download === "function") {
      try {
        const buffer = await match.quoted.download();
        let qtype = match.quoted.mtype;
        let qmedia = match.quoted;
        if ((qtype === "viewOnceMessage" || qtype === "viewOnceMessageV2") && match.quoted.message) {
          const innerQ = match.quoted.message;
          qtype = getContentType(innerQ);
          qmedia = innerQ[qtype] || match.quoted;
        }
        const messageContent = buildViewOnceContent(
          qtype, buffer, qmedia, qmedia.caption || qmedia.text || "", DESCRIPTION
        );
        if (messageContent) {
          return await client.sendMessage(from, messageContent, options);
        }
      } catch (e) {
        console.error("vv quoted fallback Error:", e);
      }
    }

    return await client.sendMessage(from, {
      text: "❌ Store me ye view once message nahi mila.\nStore har 5 minute me saaf ho jata hai, is liye view once aate hi foran .vv use karein, ya `.antiviewonce on` rakhein."
    }, { quoted: message });
  } catch (error) {
    console.error("vv Error:", error);
    await client.sendMessage(from, {
      text: "❌ Error fetching vv message:\n" + error.message
    }, { quoted: message });
  }
});

cmd({
  pattern: "vv2",
  alias: ["wah", "ohh", "oho", "🙂", "😂", "❤️", "💋", "🥵", "🌚", "😒", "nice", "ok"],
  desc: "Owner Only - retrieve quoted message back to user",
  category: "owner",
  filename: __filename
}, async (client, message, match, { from, isCreator, userConfig }) => {
  try {
    if (!isCreator) {
      return; // Simply return without any response if not owner
    }

    if (!match.quoted) {
      return await client.sendMessage(from, {
        text: "*🍁 Please reply to a view once message!*"
      }, { quoted: message });
    }

    const buffer = await match.quoted.download();
    const mtype = match.quoted.mtype;
    const originalCaption = match.quoted.text || '';
    const options = { quoted: message };

    // Get DESCRIPTION from userConfig if available, otherwise use config.DESCRIPTION
    const DESCRIPTION = userConfig?.DESCRIPTION || config.DESCRIPTION;

    let messageContent = {};
    switch (mtype) {
      case "imageMessage":
        messageContent = {
          image: buffer,
          caption: originalCaption ? `${originalCaption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`,
          mimetype: match.quoted.mimetype || "image/jpeg"
        };
        break;
      case "videoMessage":
        messageContent = {
          video: buffer,
          caption: originalCaption ? `${originalCaption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`,
          mimetype: match.quoted.mimetype || "video/mp4"
        };
        break;
      case "audioMessage":
        messageContent = {
          audio: buffer,
          mimetype: "audio/mp4",
          ptt: match.quoted.ptt || false
        };
        break;
      default:
        return await client.sendMessage(from, {
          text: "❌ Only image, video, and audio messages are supported"
        }, { quoted: message });
    }

    // Forward to user's DM
    await client.sendMessage(message.sender, messageContent, options);
  } catch (error) {
    console.error("vv Error:", error);
    await client.sendMessage(from, {
      text: "❌ Error fetching vv message:\n" + error.message
    }, { quoted: message });
  }
});
