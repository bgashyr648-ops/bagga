'use strict'

const { cmd } = require('../command')
const {
	prepareWAMessageMedia,
	proto,
	downloadMediaMessage,
	downloadContentFromMessage
} = require('@whiskeysockets/baileys')
const { randomBytes } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')

const ffmpegStatic = require('ffmpeg-static')

const _execFile = promisify(execFile)
// 'ffmpeg' ko ffmpeg-static ke path se replace karta hai (system ffmpeg ki zaroorat nahi)
const execFileAsync = (bin, args, opts = {}) =>
	_execFile(bin === 'ffmpeg' ? (ffmpegStatic || 'ffmpeg') : bin, args, {
		maxBuffer: 64 * 1024 * 1024,
		...opts
	})
const MAX_DURATION = 25
const SESSION_SECONDS = 60
const DEFAULT_PACK = 'NOBITA-MD'
const DEFAULT_AUTHOR = 'HAMID-FIDA'

if (!globalThis.__smdAudioStickerSessions) globalThis.__smdAudioStickerSessions = new Map()
const sessions = globalThis.__smdAudioStickerSessions

/* ───────────── Proto patch (audio sticker support) ───────────── */

function patchProtoInstance(p) {
	const M = p?.Message
	if (!M || M.__audioStickerPatchedV3) return

	if (M.StickerMessage) {
		const prevStickerEncode = M.StickerMessage.encode
		M.StickerMessage.encode = function (message, writer) {
			const audio = message?.audioMessage
			if (audio && Object.prototype.hasOwnProperty.call(message, 'audioMessage')) {
				delete message.audioMessage
			}
			const w = prevStickerEncode.call(this, message, writer)
			if (audio && M.AudioMessage) {
				message.audioMessage = audio
				M.AudioMessage.encode(audio, w.uint32(210).fork()).ldelim()
			}
			return w
		}

		if (typeof M.StickerMessage.fromObject === 'function') {
			const prevStickerFromObj = M.StickerMessage.fromObject
			M.StickerMessage.fromObject = function (object) {
				const msg = prevStickerFromObj.call(this, object)
				if (object?.audioMessage) {
					msg.audioMessage = M.AudioMessage?.fromObject
						? M.AudioMessage.fromObject(object.audioMessage)
						: object.audioMessage
				}
				return msg
			}
		}
	}

	const prevMsgEncode = M.encode
	M.encode = function (message, writer) {
		const asm = message?.audioStickerMessage
		if (asm) {
			if (Object.prototype.hasOwnProperty.call(message, 'stickerMessage')) delete message.stickerMessage
			if (Object.prototype.hasOwnProperty.call(message, 'audioStickerMessage')) delete message.audioStickerMessage
		}
		const w = prevMsgEncode.call(this, message, writer)
		if (asm && M.FutureProofMessage) {
			message.audioStickerMessage = asm
			M.FutureProofMessage.encode(asm, w.uint32(1074).fork()).ldelim()
		}
		return w
	}

	if (typeof M.fromObject === 'function') {
		const prevMsgFromObj = M.fromObject
		M.fromObject = function (object) {
			const msg = prevMsgFromObj.call(this, object)
			if (object?.audioStickerMessage) {
				const inner = object.audioStickerMessage.message || object.audioStickerMessage
				if (inner?.stickerMessage && object.audioStickerMessage.message?.stickerMessage?.audioMessage) {
					inner.stickerMessage.audioMessage = object.audioStickerMessage.message.stickerMessage.audioMessage
				}
				msg.audioStickerMessage = { message: inner }
				delete msg.stickerMessage
				if (inner) Object.setPrototypeOf(msg, inner)
			}
			return msg
		}
	}

	M.__audioStickerPatchedV3 = true
}

async function ensurePatched() {
	patchProtoInstance(proto)
	for (const pkg of ['baileys', '@whiskeysockets/baileys']) {
		try {
			const mod = await import(pkg)
			if (mod?.proto) patchProtoInstance(mod.proto)
			if (mod?.default?.proto) patchProtoInstance(mod.default.proto)
		} catch {}
	}
}

/* ───────────── Message helpers (raw Baileys message) ───────────── */

function unwrap(raw) {
	let cur = raw || {}
	for (let i = 0; i < 6 && cur; i++) {
		const next =
			cur.ephemeralMessage?.message ||
			cur.viewOnceMessageV2?.message ||
			cur.viewOnceMessageV2Extension?.message ||
			cur.viewOnceMessage?.message ||
			cur.documentWithCaptionMessage?.message ||
			cur.editedMessage?.message
		if (!next) break
		cur = next
	}
	return cur || {}
}

function getQuotedRaw(mek) {
	const msg = unwrap(mek?.message)
	for (const v of Object.values(msg)) {
		const q = v?.contextInfo?.quotedMessage
		if (q) return unwrap(q)
	}
	return null
}

// returns { kind: 'video'|'image'|'webp'|'audio'|null, obj, dl, mime, seconds, isAnimated }
function mediaOf(rawMsg) {
	const msg = unwrap(rawMsg)
	if (msg.videoMessage) {
		const o = msg.videoMessage
		return { kind: 'video', obj: o, dl: 'video', mime: o.mimetype || 'video/mp4', seconds: Number(o.seconds || 0) }
	}
	if (msg.stickerMessage) {
		const o = msg.stickerMessage
		return { kind: 'webp', obj: o, dl: 'sticker', mime: 'image/webp', seconds: 0, isAnimated: !!o.isAnimated }
	}
	if (msg.imageMessage) {
		const o = msg.imageMessage
		return { kind: 'image', obj: o, dl: 'image', mime: o.mimetype || 'image/jpeg', seconds: 0 }
	}
	if (msg.audioMessage) {
		const o = msg.audioMessage
		return { kind: 'audio', obj: o, dl: 'audio', mime: o.mimetype || 'audio/mpeg', seconds: Number(o.seconds || 0) }
	}
	if (msg.documentMessage) {
		const o = msg.documentMessage
		const mime = String(o.mimetype || '').toLowerCase()
		if (/^video/.test(mime)) return { kind: 'video', obj: o, dl: 'document', mime, seconds: 0 }
		if (/^audio/.test(mime)) return { kind: 'audio', obj: o, dl: 'document', mime, seconds: 0 }
		if (/^image/.test(mime)) return { kind: 'image', obj: o, dl: 'document', mime, seconds: 0 }
	}
	return { kind: null }
}

async function downloadBuffer(info, mek, conn) {
	if (!info?.obj) return null
	try {
		const stream = await downloadContentFromMessage(info.obj, info.dl)
		const chunks = []
		for await (const c of stream) chunks.push(c)
		const buf = Buffer.concat(chunks)
		if (buf.length) return buf
	} catch {}
	try {
		const synthetic = {
			key: { remoteJid: mek?.key?.remoteJid || 'status@broadcast', id: '0' },
			message: { [`${info.dl}Message`]: info.obj }
		}
		const buf = await downloadMediaMessage(
			synthetic,
			'buffer',
			{},
			{
				logger: { info() {}, error() {}, warn() {}, debug() {}, trace() {}, child() { return this } },
				reuploadRequest: conn?.updateMediaMessage
			}
		)
		if (buf?.length) return buf
	} catch {}
	return null
}

/* ───────────── Sticker building ───────────── */

function buildExifPayload(packname, author) {
	const json = {
		'sticker-pack-id': 'com.nobitamd.audiosticker',
		'sticker-pack-name': String(packname ?? ''),
		'sticker-pack-publisher': String(author ?? ''),
		emojis: ['🔊']
	}
	const exifAttr = Buffer.from([
		0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
		0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
		0x00, 0x00, 0x16, 0x00, 0x00, 0x00
	])
	const jsonBuff = Buffer.from(JSON.stringify(json), 'utf-8')
	const exif = Buffer.concat([exifAttr, jsonBuff])
	exif.writeUIntLE(jsonBuff.length, 14, 4)
	return exif
}

function injectExifRiffFallback(webpBuffer, exifData) {
	if (
		!Buffer.isBuffer(webpBuffer) ||
		webpBuffer.length < 16 ||
		webpBuffer.toString('ascii', 0, 4) !== 'RIFF' ||
		webpBuffer.toString('ascii', 8, 12) !== 'WEBP'
	) return webpBuffer

	const chunks = []
	let offset = 12
	let hasVp8x = false
	let isAnim = false

	while (offset + 8 <= webpBuffer.length) {
		const id = webpBuffer.toString('ascii', offset, offset + 4)
		const size = webpBuffer.readUInt32LE(offset + 4)
		const padded = size + (size % 2)
		const end = Math.min(webpBuffer.length, offset + 8 + padded)
		const rawChunk = Buffer.from(webpBuffer.subarray(offset, end))
		if (id === 'VP8X') hasVp8x = true
		if (id === 'ANIM' || id === 'ANMF') isAnim = true
		if (id !== 'EXIF') chunks.push({ id, rawChunk })
		offset = end
	}

	if (!hasVp8x) {
		const vp8x = Buffer.alloc(18)
		vp8x.write('VP8X', 0, 4, 'ascii')
		vp8x.writeUInt32LE(10, 4)
		vp8x[8] = 0x18
		vp8x.writeUIntLE(511, 12, 3)
		vp8x.writeUIntLE(511, 15, 3)
		chunks.unshift({ id: 'VP8X', rawChunk: vp8x })
	} else {
		const e = chunks.find(c => c.id === 'VP8X')
		if (e && e.rawChunk.length >= 18) {
			e.rawChunk[8] |= 0x08
			if (isAnim) e.rawChunk[8] |= 0x02
		}
	}

	const padByte = exifData.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0)
	const exifHeader = Buffer.alloc(8)
	exifHeader.write('EXIF', 0, 4, 'ascii')
	exifHeader.writeUInt32LE(exifData.length, 4)
	chunks.push({ id: 'EXIF', rawChunk: Buffer.concat([exifHeader, exifData, padByte]) })

	const body = Buffer.concat(chunks.map(c => c.rawChunk))
	const header = Buffer.alloc(12)
	header.write('RIFF', 0, 4, 'ascii')
	header.writeUInt32LE(body.length + 4, 4)
	header.write('WEBP', 8, 4, 'ascii')
	return Buffer.concat([header, body])
}

async function addStickerExif(webpBuffer, packname, author) {
	const exifData = buildExifPayload(packname, author)
	try {
		const webpMod = await import('node-webpmux')
		const WebpImage = webpMod.default?.Image || webpMod.Image || webpMod.default
		if (WebpImage) {
			const img = new WebpImage()
			await img.load(webpBuffer)
			img.exif = exifData
			return await img.save(null)
		}
	} catch {}
	return injectExifRiffFallback(webpBuffer, exifData)
}

function isWebpAnimated(buf) {
	if (!Buffer.isBuffer(buf) || buf.length < 22) return false
	if (buf.toString('ascii', 12, 16) === 'VP8X' && (buf[20] & 0x02) !== 0) return true
	return buf.includes(Buffer.from('ANIM'))
}

async function videoBufferToAnimatedWebp(buffer) {
	const tmpId = randomBytes(6).toString('hex')
	const inPath = path.join(os.tmpdir(), `as_vid_${tmpId}.mp4`)
	const outPath = path.join(os.tmpdir(), `as_out_${tmpId}.webp`)

	const encodeAttempt = async (fps, qv) => {
		await execFileAsync('ffmpeg', [
			'-y', '-i', inPath,
			'-t', String(MAX_DURATION),
			'-vf', `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`,
			'-c:v', 'libwebp',
			'-lossless', '0',
			'-compression_level', '6',
			'-q:v', String(qv),
			'-loop', '0',
			'-preset', 'picture',
			'-an',
			'-vsync', '0',
			outPath
		])
		return await fs.readFile(outPath)
	}

	try {
		await fs.writeFile(inPath, buffer)
		const profiles = [[10, 50], [8, 36], [6, 24], [5, 16]]
		let webp = null
		for (const [fps, qv] of profiles) {
			webp = await encodeAttempt(fps, qv)
			if (webp.length <= 880 * 1024) break
		}
		return webp
	} finally {
		await fs.unlink(inPath).catch(() => {})
		await fs.unlink(outPath).catch(() => {})
	}
}

async function imageBufferToWebp(buffer) {
	try {
		const sharp = require('sharp')
		return await sharp(buffer, { animated: true })
			.rotate()
			.resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
			.webp({ quality: 82 })
			.toBuffer()
	} catch {
		const tmpId = randomBytes(6).toString('hex')
		const inPath = path.join(os.tmpdir(), `as_img_${tmpId}.jpg`)
		const outPath = path.join(os.tmpdir(), `as_img_out_${tmpId}.webp`)
		try {
			await fs.writeFile(inPath, buffer)
			await execFileAsync('ffmpeg', [
				'-y', '-i', inPath,
				'-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1',
				'-c:v', 'libwebp',
				'-lossless', '0',
				'-q:v', '80',
				'-an',
				outPath
			])
			return await fs.readFile(outPath)
		} finally {
			await fs.unlink(inPath).catch(() => {})
			await fs.unlink(outPath).catch(() => {})
		}
	}
}

async function buildStickerWithExif(buffer, kind, packname, author) {
	let rawWebp = buffer
	if (kind === 'video') rawWebp = await videoBufferToAnimatedWebp(buffer)
	else if (kind === 'image') rawWebp = await imageBufferToWebp(buffer)
	return await addStickerExif(rawWebp, packname, author)
}

/* ───────────── Audio building ───────────── */

function parseFfmpegDuration(stderrText) {
	const matches = [...String(stderrText || '').matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)]
	if (!matches.length) return 0
	const last = matches[matches.length - 1]
	const sec = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])
	return Number.isFinite(sec) ? sec : 0
}

function generateWaveform(seedBuf, length = 64) {
	const wf = Buffer.alloc(length)
	for (let i = 0; i < length; i++) {
		const b = seedBuf && seedBuf.length ? seedBuf[(i * 19 + 7) % seedBuf.length] : i * 11
		wf[i] = 18 + (b % 76)
	}
	return wf
}

async function convertToOggOpus(buffer, ext = 'mp3') {
	const tmpId = randomBytes(6).toString('hex')
	const inPath = path.join(os.tmpdir(), `ptt_in_${tmpId}.${ext}`)
	const outPath = path.join(os.tmpdir(), `ptt_out_${tmpId}.ogg`)
	try {
		await fs.writeFile(inPath, buffer)
		const { stderr } = await execFileAsync('ffmpeg', [
			'-y', '-i', inPath,
			'-vn',
			'-map', '0:a:0',
			'-t', String(MAX_DURATION),
			'-af', 'aresample=48000:async=1:first_pts=0',
			'-c:a', 'libopus',
			'-b:a', '48k',
			'-vbr', 'on',
			'-compression_level', '10',
			'-ac', '1',
			'-ar', '48000',
			'-application', 'audio',
			'-avoid_negative_ts', 'make_zero',
			'-f', 'ogg',
			outPath
		])
		const oggBuffer = await fs.readFile(outPath)
		if (!oggBuffer || oggBuffer.length < 200) throw new Error('Audio output is empty or too short.')
		return { oggBuffer, realSeconds: parseFfmpegDuration(stderr) }
	} finally {
		await fs.unlink(inPath).catch(() => {})
		await fs.unlink(outPath).catch(() => {})
	}
}

async function buildAudioMessageFromBuffer(conn, buffer, ext, fallbackSeconds = 0) {
	const { oggBuffer, realSeconds } = await convertToOggOpus(buffer, ext)

	const { audioMessage } = await prepareWAMessageMedia(
		{ audio: oggBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true },
		{ upload: conn.waUploadToServer }
	)

	const chosenSec = realSeconds > 0 ? realSeconds : fallbackSeconds > 0 ? fallbackSeconds : 5
	audioMessage.seconds = Math.max(1, Math.min(MAX_DURATION, Math.round(chosenSec)))
	audioMessage.ptt = true
	audioMessage.mimetype = 'audio/ogg; codecs=opus'
	if (!audioMessage.waveform || !audioMessage.waveform.length) {
		audioMessage.waveform = generateWaveform(oggBuffer)
	}
	return audioMessage
}

async function sendCombinedAudioSticker(conn, chat, stickerBuffer, isAnimated, audioMsg) {
	await ensurePatched()

	const prepared = await prepareWAMessageMedia(
		{ sticker: stickerBuffer, isAnimated },
		{ upload: conn.waUploadToServer }
	)

	prepared.stickerMessage.isAnimated = Boolean(isAnimated)
	prepared.stickerMessage.audioMessage = audioMsg

	const payload = {
		__proto__: prepared,
		audioStickerMessage: { message: prepared },
		messageContextInfo: { messageSecret: randomBytes(32) }
	}

	await conn.relayMessage(chat, payload, {})
}

/* ───────────── Sessions ───────────── */

function clearSession(key) {
	const s = sessions.get(key)
	if (s?.timer) clearTimeout(s.timer)
	sessions.delete(key)
}

function audioExt(info) {
	if (info.kind === 'video') return 'mp4'
	if (/ogg|opus/i.test(info.mime)) return 'ogg'
	if (/mp4|m4a|aac/i.test(info.mime)) return 'm4a'
	return 'mp3'
}

/* ───────────── Command ───────────── */

cmd(
	{
		pattern: 'audiosticker',
		alias: ['stikeraudio', 'stickeraudio', 'saudio', 'figurinhasom'],
		desc: 'Create image/GIF stickers that play sound when tapped',
		category: 'convert',
		react: '🔊',
		filename: __filename
	},
	async (conn, mek, m, { from, q, prefix, command }) => {
		const chat = from || mek.key.remoteJid
		const sender = mek.key.participant || mek.key.remoteJid
		const key = `${chat}:${sender}`
		const usedPrefix = prefix || '.'
		const cmdName = command || 'audiosticker'

		const say = t => conn.sendMessage(chat, { text: t }, { quoted: mek })
		const react = e => conn.sendMessage(chat, { react: { text: e, key: mek.key } }).catch(() => {})

		const rawText = String(q || '').trim()
		const session = sessions.get(key)

		// cancel
		if (/^(cancel|stop|batal)$/i.test(rawText)) {
			if (!session) return say('⚠️ There is no active Audio Sticker session.')
			clearSession(key)
			await react('✅')
			return say('✅ Audio Sticker session cancelled.')
		}

		const own = mediaOf(mek.message)
		const qRaw = getQuotedRaw(mek)
		const quoted = qRaw ? mediaOf(qRaw) : { kind: null }

		const isVisual = i => i.kind === 'video' || i.kind === 'image' || i.kind === 'webp'
		const ownVisual = isVisual(own)
		const quotedVisual = isVisual(quoted)
		const ownAudio = own.kind === 'audio'
		const quotedAudio = quoted.kind === 'audio'

		// 1) Audio given + active session -> combine
		if (session && !session.processing && (ownAudio || quotedAudio) && !ownVisual) {
			const aInfo = ownAudio ? own : quoted
			session.processing = true
			await react('⏳')
			try {
				const audioBuf = await downloadBuffer(aInfo, mek, conn)
				if (!audioBuf) throw new Error('Failed to download the audio.')
				const audioMsg = await buildAudioMessageFromBuffer(conn, audioBuf, audioExt(aInfo), aInfo.seconds)
				await sendCombinedAudioSticker(conn, chat, session.stickerBuffer, session.isAnimated, audioMsg)
				clearSession(key)
				await react('✅')
			} catch (e) {
				session.processing = false
				console.error('[AUDIOSTICKER SESSION ERROR]', e)
				await react('❌')
				await say(`❌ Failed to combine audio with sticker: ${e?.message || e}`)
			}
			return
		}

		// 2) Nothing useful -> help / session reminder
		if (!ownVisual && !quotedVisual && !ownAudio && !quotedAudio) {
			if (session) {
				const rem = Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 1000))
				return say(
					`⏳ *SESSION ACTIVE (${rem}s left)*\n\n` +
					`Reply to an *MP3 / Voice Note* with \`${usedPrefix}${cmdName}\`.\n` +
					`Cancel: \`${usedPrefix}${cmdName} cancel\``
				)
			}
			return say(
				`✦ *AUDIO STICKER* ✦\n` +
				`> _Sticker that plays sound when tapped._\n\n` +
				`╭─「 *PHOTO MODE* 」\n` +
				`│ 1. Reply to a *Photo/Sticker* with \`${usedPrefix}${cmdName}\`\n` +
				`│ 2. Within *${SESSION_SECONDS}s* reply to an *MP3 / Voice Note* with \`${usedPrefix}${cmdName}\`\n` +
				`╰───────────────\n\n` +
				`╭─「 *VIDEO MODE* 」\n` +
				`│ ◦ Reply to a *Video (max ${MAX_DURATION}s)* with \`${usedPrefix}${cmdName}\`\n` +
				`│ ◦ Custom pack: \`${usedPrefix}${cmdName} Pack|Author\`\n` +
				`╰───────────────`
			)
		}

		// 3) Audio only, no session
		if (!ownVisual && !quotedVisual) {
			return say(
				`⚠️ *NO PHOTO / STICKER SELECTED*\n\n` +
				`First reply to a *Photo / Sticker* with \`${usedPrefix}${cmdName}\`, then reply to the audio.`
			)
		}

		// 4) Visual given -> build sticker
		await react('⏳')
		try {
			await ensurePatched()

			const [packRaw, authRaw] = rawText.includes('|') ? rawText.split('|').map(s => s.trim()) : [rawText, '']
			const packname = packRaw || global.stickers?.packname || DEFAULT_PACK
			const author = authRaw || global.stickers?.author || DEFAULT_AUTHOR

			const vInfo = ownVisual ? own : quoted
			const isVideo = vInfo.kind === 'video'

			if (isVideo && vInfo.seconds > MAX_DURATION) {
				await react('❌')
				return say(`⚠️ Maximum video duration is *${MAX_DURATION} seconds*.`)
			}

			const visualData = await downloadBuffer(vInfo, mek, conn)
			if (!visualData) throw new Error('Failed to download the photo/video.')

			const stickerBuffer = await buildStickerWithExif(visualData, vInfo.kind, packname, author)
			const isAnimated = isVideo || isWebpAnimated(stickerBuffer)

			// visual in this message + audio quoted
			if (ownVisual && quotedAudio) {
				const audioBuf = await downloadBuffer(quoted, mek, conn)
				if (!audioBuf) throw new Error('Failed to download the replied audio.')
				const audioMsg = await buildAudioMessageFromBuffer(conn, audioBuf, audioExt(quoted), quoted.seconds)
				await sendCombinedAudioSticker(conn, chat, stickerBuffer, isAnimated, audioMsg)
				clearSession(key)
				await react('✅')
				return
			}

			// video: use its own audio
			if (isVideo) {
				try {
					const audioMsg = await buildAudioMessageFromBuffer(conn, visualData, 'mp4', vInfo.seconds)
					await sendCombinedAudioSticker(conn, chat, stickerBuffer, true, audioMsg)
					clearSession(key)
					await react('✅')
					return
				} catch {
					// video has no audio -> fall through to session
				}
			}

			// start session, wait for audio
			clearSession(key)
			const timer = setTimeout(() => {
				if (sessions.has(key)) {
					sessions.delete(key)
					conn.sendMessage(chat, { text: `⏰ *AUDIO STICKER SESSION EXPIRED*\n> _Send the photo again to restart._` }, { quoted: mek }).catch(() => {})
				}
			}, SESSION_SECONDS * 1000)

			sessions.set(key, {
				stickerBuffer,
				isAnimated: isVideo ? true : isAnimated,
				expiresAt: Date.now() + SESSION_SECONDS * 1000,
				processing: false,
				timer
			})

			await react('🎵')
			return say(
				`✦ *AUDIO STICKER SESSION STARTED* ✦\n\n` +
				`│ ◦ *Pack* : ${packname}\n` +
				`│ ◦ *Author* : ${author}\n` +
				`│ ◦ *Type* : ${isAnimated || isVideo ? 'Animated' : 'Static'}\n` +
				`│ ◦ *Max Audio* : ${MAX_DURATION}s\n` +
				`│ ◦ *Timeout* : ${SESSION_SECONDS}s\n\n` +
				`➜ Now reply to an *MP3 / Voice Note* with \`${usedPrefix}${cmdName}\`\n` +
				`➜ Cancel: \`${usedPrefix}${cmdName} cancel\``
			)
		} catch (e) {
			console.error('[AUDIOSTICKER ERROR]', e)
			await react('❌')
			await say(`❌ Failed to process media: ${e?.message || e}`)
		}
	}
)
