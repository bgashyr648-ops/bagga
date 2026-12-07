const { cmd } = require("../command");
const config = require("../config");
const { downloadContentFromMessage, getContentType } = require("@whiskeysockets/baileys");
const { loadMessage } = require("../lib/store");

// View once media nikalo. WhatsApp view once 3 forms me bhejta hai:
// 1) wrapped: viewOnceMessage / viewOnceMessageV2 ke andar image/video/audio
// 2) bare: seedha imageMessage/videoMessage/audioMessage jis par viewOnce: true ho
//    (user ke log me yehi form tha - is liye pehla version store me dhoondh nahi paya)
// 3) ephemeralMessage ke andar wrapped ya bare
// strict=true: sirf viewOnce flag wali media; strict=false: url/directPath wali koi bhi media
function findViewOnceMedia(content, strict) {
  if (!content || typeof content !== "object") return null;
  if (content.ephemeralMessage && content.ephemeralMessage.message) {
    const found = findViewOnceMedia(content.ephemeralMessage.message, strict);
    if (found) return found;
  }
  if (content.viewOnceMessage && content.viewOnceMessage.message) {
    return findViewOnceMedia(content.viewOnceMessage.message, strict);
  }
  if (content.viewOnceMessageV2 && content.viewOnceMessageV2.message) {
    return findViewOnceMedia(content.viewOnceMessageV2.message, strict);
  }
  const type = getContentType(content);
  if (type !== "imageMessage" && type !== "videoMessage" && type !== "audioMessage") return null;
  const media = content[type];
  if (!media || (!media.url && !media.directPath)) return null;
  if (strict && media.viewOnce !== true) return null;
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
    let storeState = "miss"; // miss | no-media | download-fail

    // 1) Pehle store se recover karo: key -> stored message -> url + directPath -> download
    try {
      const stored = await loadMessage(targetId);
      if (stored && stored.message) {
        const found = findViewOnceMedia(stored.message.message, true)
          || findViewOnceMedia(stored.message.message, false);
        if (found) {
          try {
            const buffer = await downloadViewOnceBuffer(found.type, found.media);
            const messageContent = buildViewOnceContent(
              found.type, buffer, found.media, found.media.caption || "", DESCRIPTION
            );
            if (messageContent) {
              return await client.sendMessage(from, messageContent, options);
            }
          } catch (e) {
            console.error("vv store download Error:", e);
            storeState = "download-fail";
          }
        } else {
          storeState = "no-media";
        }
      }
    } catch (e) {
      console.error("vv store Error:", e);
    }

    // 2) Quoted message se direct: url + directPath nikal kar download karo
    // (reply karte waqt WhatsApp quoted media ki keys aksar hata deta hai, is liye ye sirf backup hai)
    if (match && match.quoted) {
      try {
        let qcontent = null;
        if (match.quoted.message) {
          qcontent = match.quoted.message;
        } else if (match.quoted.mtype) {
          qcontent = {};
          qcontent[match.quoted.mtype] = match.quoted;
        }
        const qfound = qcontent
          ? (findViewOnceMedia(qcontent, true) || findViewOnceMedia(qcontent, false))
          : null;
        if (qfound) {
          const buffer = await downloadViewOnceBuffer(qfound.type, qfound.media);
          const messageContent = buildViewOnceContent(
            qfound.type, buffer, qfound.media, qfound.media.caption || qfound.media.text || "", DESCRIPTION
          );
          if (messageContent) {
            return await client.sendMessage(from, messageContent, options);
          }
        }
      } catch (e) {
        console.error("vv quoted direct Error:", e);
      }
    }

    // 3) Aakhri fallback: purana quoted.download()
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

    // Alag-alag wajah, alag jawab - taake pata chale asal masla kya hai
    if (storeState === "download-fail") {
      return await client.sendMessage(from, {
        text: "❌ Media mil gaya lekin download nahi ho saka.\nShayad view once pehle khul chuka hai — khulne ke baad WhatsApp media hata deta hai. `.antiviewonce on` rakhein to aate hi save ho jata hai."
      }, { quoted: message });
    }
    if (storeState === "no-media") {
      return await client.sendMessage(from, {
        text: "❌ Store me message mil gaya lekin usme view once media nahi mila."
      }, { quoted: message });
    }
    return await client.sendMessage(from, {
      text: "❌ Store me ye view once message nahi mila.\nBot restart hone par store file mit jati hai, aur store har 5 minute me saaf bhi hota hai. Is liye view once aate hi foran .vv use karein, ya `.antiviewonce on` rakhein."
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
