'use strict'
// Modifica solamente relayExistingSoundSticker en src/system/soundStickerCore.js.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd()
const target = path.join(root, 'src', 'system', 'soundStickerCore.js')
const marker = '// KENNYBOT_REUPLOAD_NEWSLETTER_V2'

const replacement = `// KENNYBOT_REUPLOAD_NEWSLETTER_V2
// Descarga el contenido cifrado del chat y lo vuelve a subir sin cifrar a las rutas
// de multimedia de newsletter. No modifica la captura de audio de terceros.
async function relayExistingSoundSticker(sock, chat, sticker) {
    soundStickerEncoderPatch()

    if (!String(chat || '').endsWith('@newsletter')) {
        throw new Error('El destino no es un canal de WhatsApp.')
    }
    if (typeof sock?.waUploadToServer !== 'function') {
        throw new Error('El socket no ofrece waUploadToServer().')
    }
    if (!sticker?.fileSha256 || !sticker?.mediaKey) {
        throw new Error('El sticker citado no tiene las referencias necesarias para descargarse.')
    }

    // Conservar el sistema actual, ya funcional, de recuperación de audio de terceros.
    const embedded = sticker.audioMessage || sticker.audio
    let audio
    if (embedded?.mediaKey && embedded?.fileSha256) {
        audio = embedded
    } else {
        const saved = await recallIncomingStickerAudio(sticker)
        if (saved) {
            try {
                audio = proto.Message.AudioMessage.decode(saved)
            } catch (error) {
                throw new Error('El audio recuperado del registro no es válido: ' + error.message)
            }
        }
    }
    if (!audio?.mediaKey || !audio?.fileSha256) {
        throw new Error('No se pudo recuperar la referencia al audio de este sticker.')
    }

    async function downloadLimited(media, type, limit) {
        const stream = await downloadContentFromMessage(media, type)
        const pieces = []
        let length = 0
        try {
            for await (const chunk of stream) {
                const part = Buffer.from(chunk)
                length += part.length
                if (length > limit) throw new Error('El archivo ' + type + ' excede el límite de tamaño.')
                pieces.push(part)
            }
        } finally {
            stream.destroy?.()
        }
        if (!length) throw new Error('El archivo ' + type + ' descargado está vacío.')
        return Buffer.concat(pieces, length)
    }

    const webp = await downloadLimited(sticker, 'sticker', 15 * 1024 * 1024)
    if (webp.toString('ascii', 0, 4) !== 'RIFF' ||
        webp.toString('ascii', 8, 12) !== 'WEBP') {
        throw new Error('El sticker recibido no es un WebP válido.')
    }
    const ogg = await downloadLimited(audio, 'audio', 15 * 1024 * 1024)
    if (ogg.toString('ascii', 0, 4) !== 'OggS') {
        throw new Error('El audio recibido no es un OGG válido.')
    }

    // jid activa la ruta de carga cruda de Baileys para newsletters.
    // Requiere conservar los parches multimedia de Baileys rc13 ya instalados.
    const options = { jid: chat, upload: sock.waUploadToServer }
    const [preparedSticker, preparedAudio] = await Promise.all([
        prepareWAMessageMedia({
            sticker: webp,
            mimetype: 'image/webp',
            isAnimated: Boolean(sticker.isAnimated),
            ...(Number(sticker.width) > 0 ? { width: Number(sticker.width) } : {}),
            ...(Number(sticker.height) > 0 ? { height: Number(sticker.height) } : {})
        }, options),
        prepareWAMessageMedia({
            audio: ogg,
            mimetype: 'audio/ogg; codecs=opus',
            seconds: Math.max(1, Number(audio.seconds) || 1),
            ptt: Boolean(audio.ptt)
        }, options)
    ])

    const s = preparedSticker?.stickerMessage
    const a = preparedAudio?.audioMessage
    if (!s?.directPath || !s?.fileSha256 || !a?.directPath || !a?.fileSha256) {
        throw new Error('WhatsApp no devolvió rutas válidas para el sticker y el audio del canal.')
    }

    // Los ficheros de newsletter se suben sin la clave de cifrado del chat.
    const audioForChannel = proto.Message.AudioMessage.create({
        url: a.url,
        directPath: a.directPath,
        fileSha256: a.fileSha256,
        fileLength: a.fileLength,
        mimetype: 'audio/ogg; codecs=opus',
        seconds: Math.max(1, Number(audio.seconds) || 1),
        ptt: Boolean(audio.ptt),
        waveform: audio.waveform || Uint8Array.from(new Array(64).fill(24))
    })
    const payload = proto.Message.StickerMessage.create({
        ...s,
        isAnimated: Boolean(sticker.isAnimated),
        width: Number(sticker.width) || s.width,
        height: Number(sticker.height) || s.height
    })
    const key = attachmentKey(payload)
    if (!key) throw new Error('No se pudo asociar el audio al sticker subido.')
    attachment.set(key, proto.Message.AudioMessage.encode(audioForChannel).finish())

    try {
        const built = generateWAMessageFromContent(
            chat,
            { stickerMessage: payload },
            { userJid: sock.user?.id }
        )
        await sock.relayMessage(chat, built.message, { messageId: built.key.id })
        console.log('[stickercanal] Re-subida multimedia solicitada', {
            canal: chat,
            stickerBytes: webp.length,
            audioBytes: ogg.length,
            messageId: built.key.id
        })
        return { seconds: Number(audio.seconds) || null, bytes: webp.length }
    } finally {
        attachment.delete(key)
    }
}
`

try {
    if (!fs.existsSync(target)) throw new Error('No existe ' + target)
    const source = fs.readFileSync(target, 'utf8')
    if (source.includes(marker)) {
        console.log('El parche ya está presente. No se ha modificado el archivo.')
        process.exit(0)
    }
    const beginText = 'async function relayExistingSoundSticker(sock, chat, sticker)'
    const start = source.indexOf(beginText)
    const end = source.indexOf('\nmodule.exports =', start)
    if (start < 0 || end < 0 || source.indexOf(beginText, start + 1) >= 0) {
        throw new Error('No encontré una única función relayExistingSoundSticker compatible; no se modificó nada.')
    }
    if (!source.includes('async function recallIncomingStickerAudio(') ||
        !source.includes('function soundStickerEncoderPatch()')) {
        throw new Error('La versión instalada no tiene la recuperación de audio de terceros esperada; no se modificó nada.')
    }
    const updated = source.slice(0, start) + replacement + source.slice(end)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backup = target + '.backup-' + stamp
    const checkFile = target + '.check-' + process.pid + '.js'
    fs.writeFileSync(checkFile, updated, 'utf8')
    try { execFileSync(process.execPath, ['--check', checkFile], { stdio: 'pipe' }) }
    finally { fs.rmSync(checkFile, { force: true }) }
    fs.copyFileSync(target, backup)
    fs.writeFileSync(target, updated, 'utf8')
    console.log('Parche aplicado. Respaldo: ' + backup)
    console.log('Solo cambió relayExistingSoundSticker. Reinicia KennyBot para probar.')
} catch (error) {
    console.error('No se aplicó el parche:', error.message)
    process.exitCode = 1
}
