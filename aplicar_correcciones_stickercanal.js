/* Aplicador seguro: corrige recuperación, Opus y valida protobuf al publicar.
 * Ejecutar en la raíz de KennyBotV2: node aplicar_correcciones_stickercanal.js
 * Conserva backups; solo modifica src/system/soundStickerCore.js
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const target = path.join(process.cwd(), 'src', 'system', 'soundStickerCore.js')
const MARKER = 'STICKERCANAL_OPUS_VALIDATOR_V2'
if (!fs.existsSync(target)) {
    console.error('No se encontró:', target)
    process.exit(1)
}
const original = fs.readFileSync(target, 'utf8')
if (original.includes(MARKER)) {
    console.log('La corrección ya está instalada. No se duplicaron cambios.')
    process.exit(0)
}
let updated = original
function replaceSection(start, end, insert, description) {
    const a = updated.indexOf(start)
    const b = a < 0 ? -1 : updated.indexOf(end, a + start.length)
    if (a === -1 || b === -1 || updated.indexOf(start, a + start.length) !== -1 || b <= a) {
        throw new Error('Versión incompatible: no se localizó la sección: ' + description)
    }
    updated = updated.slice(0, a) + insert + updated.slice(b)
}
try {
    const recoveryStarts = [
        '    // Conservar el sistema actual, ya funcional, de recuperación de audio de terceros.',
        '    // No cambia el registro ni la decodificación existente. Inspecciona'
    ]
    const recoveryStart = recoveryStarts.find(x => updated.includes(x))
    if (!recoveryStart) throw new Error('No coincide el bloque de recuperación de audio.')
    replaceSection(recoveryStart, '    async function downloadLimited(media, type, limit) {', "    // Recuperar primero la referencia incrustada y después el registro.\n    // La ausencia de audio recuperable NO puede suplirse inventando mediaKey.\n    const embedded = sticker.audioMessage || sticker.audio\n    let audio = embedded || null\n    let audioOrigin = embedded ? 'incrustado' : 'ninguno'\n    if (!audio?.mediaKey || !audio?.fileSha256) {\n        const saved = await recallIncomingStickerAudio(sticker)\n        if (saved) {\n            try {\n                const recovered = proto.Message.AudioMessage.decode(saved)\n                if (recovered?.mediaKey && recovered?.fileSha256) {\n                    audio = recovered\n                    audioOrigin = 'registro'\n                }\n            } catch (error) {\n                console.warn('[stickercanal] Registro de audio ilegible:', error.message)\n            }\n        }\n    }\n    if (!audio?.mediaKey || !audio?.fileSha256) {\n        console.warn('[stickercanal][AUDIO-DIAG]', {\n            perfil: sock.botProfileId || 'desconocido',\n            origen: audioOrigin,\n            stickerSha: Boolean(sticker.fileSha256),\n            stickerDirectPath: Boolean(sticker.directPath),\n            audioIncrustado: Boolean(embedded),\n            audioMediaKey: Boolean(audio?.mediaKey),\n            audioSha: Boolean(audio?.fileSha256),\n            audioDirectPath: Boolean(audio?.directPath)\n        })\n        throw new Error(\n            'Este sticker llegó sin una referencia de audio descargable. ' +\n            'Reenvía el sticker sonoro original al chat del bot y vuelve a responderle con .stickercanal; ' +\n            'si sigue fallando, revisa [AUDIO-DIAG].'\n        )\n    }\n\n", 'recuperación')
    replaceSection('    // KENNYBOT_AUDIO_OGG_NORMALIZER_V1',
        '    // jid activa la ruta de carga cruda de Baileys para newsletters.',
        "    // STICKERCANAL_OPUS_VALIDATOR_V2: normalizar SIEMPRE a OGG/Opus.\n    // Un encabezado OggS no garantiza que el códec sea Opus ni que tenga muestras.\n    const originalAudio = await downloadLimited(audio, 'audio', 15 * 1024 * 1024)\n    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kennybot-canal-opus-'))\n    let ogg\n    let realAudioSeconds = Math.max(1, Math.ceil(Number(audio.seconds) || 1))\n    try {\n        const sourceFile = path.join(tempDir, 'audio-original.bin')\n        const opusFile = path.join(tempDir, 'audio-verificado.ogg')\n        await fsp.writeFile(sourceFile, originalAudio)\n\n        // Limita el tiempo máximo y normaliza canales, frecuencia y metadatos.\n        // No publica contenido si el codificador no consigue leer el audio.\n        try {\n            await callProgram(FFMPEG, [\n                '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',\n                '-i', sourceFile, '-map', '0:a:0', '-vn',\n                '-ac', '1', '-ar', '48000',\n                '-c:a', 'libopus', '-b:a', '48k',\n                '-map_metadata', '-1', '-f', 'ogg', opusFile\n            ], 90000)\n        } catch (error) {\n            throw new Error('El audio del sticker no se pudo normalizar a OGG/Opus: ' + error.message)\n        }\n\n        ogg = await fsp.readFile(opusFile)\n        if (ogg.length < 100 || ogg.length > 15 * 1024 * 1024 ||\n            ogg.toString('ascii', 0, 4) !== 'OggS') {\n            throw new Error('El archivo OGG/Opus normalizado está vacío o fuera del límite permitido.')\n        }\n\n        // FFprobe comprueba codec_name=opus y duración positiva, no solo cabecera.\n        const probe = await new Promise((resolve, reject) => {\n            const child = spawn(FFPROBE, [\n                '-v', 'error', '-select_streams', 'a:0',\n                '-show_entries', 'stream=codec_name,codec_type,sample_rate:format=duration',\n                '-of', 'json', opusFile\n            ], { windowsHide: true })\n            const chunks = []\n            let stderr = ''\n            let settled = false\n            const timer = setTimeout(() => {\n                if (settled) return\n                settled = true\n                child.kill('SIGKILL')\n                reject(new Error('FFprobe agotó el tiempo de validación'))\n            }, 20000)\n            child.stdout.on('data', chunk => chunks.push(chunk))\n            child.stderr.on('data', chunk => { stderr += String(chunk).slice(0, 500) })\n            child.on('error', error => {\n                if (settled) return\n                settled = true\n                clearTimeout(timer)\n                reject(error)\n            })\n            child.on('close', code => {\n                if (settled) return\n                settled = true\n                clearTimeout(timer)\n                if (code !== 0) return reject(new Error('FFprobe falló: ' + stderr.slice(-250)))\n                try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }\n                catch (error) { reject(error) }\n            })\n        })\n        const track = probe.streams?.[0]\n        const duration = Number(probe.format?.duration)\n        if (track?.codec_name !== 'opus' || track?.codec_type !== 'audio' ||\n            !Number.isFinite(duration) || duration <= 0.05) {\n            throw new Error('El audio normalizado no contiene una pista Opus reproducible.')\n        }\n        realAudioSeconds = Math.max(1, Math.ceil(duration))\n        console.log('[stickercanal][OPUS-OK]', {\n            perfil: sock.botProfileId || 'main',\n            segundos: duration.toFixed(2),\n            bytes: ogg.length,\n            frecuencia: track.sample_rate\n        })\n    } finally {\n        await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {})\n    }\n\n", 'normalización Opus')

    // Para el audio del canal se emplea duración realmente validada.
    const relayStart = updated.indexOf('async function relayExistingSoundSticker(')
    const relayEnd = updated.indexOf('\nmodule.exports =', relayStart)
    if (relayStart === -1 || relayEnd === -1) throw new Error('No se encontró relayExistingSoundSticker().')
    let relay = updated.slice(relayStart, relayEnd)
    relay = relay.replaceAll('Math.max(1, Number(audio.seconds) || 1)', 'realAudioSeconds')
    if (!relay.includes('seconds: realAudioSeconds')) throw new Error('No se pudo actualizar la duración de audio.')

    const anchor = '        await sock.relayMessage(chat, built.message, { messageId: built.key.id })'
    if (!relay.includes(anchor)) throw new Error('No se encontró el envío del mensaje al canal.')
    relay = relay.replace(anchor, "    // Verificar que el envoltorio experimental 134 realmente incluya audio.\n        // Esta prueba no sustituye la reproducción desde otra cuenta de WhatsApp.\n        const builtSticker = built.message?.stickerMessage\n        const builtBytes = proto.Message.encode(built.message).finish()\n        const raw134 = protobufBytesField(builtBytes, 134)\n        const rawNested = raw134 && protobufBytesField(raw134, 1)\n        if (!rawNested) {\n            throw new Error('No se generó el envoltorio de audio Message.134 del sticker.')\n        }\n        const rawSticker = protobufBytesField(rawNested, 26)\n        const embeddedBytes = rawSticker && protobufBytesField(rawSticker, 26)\n        if (!embeddedBytes) {\n            throw new Error('El mensaje del canal se generó sin el AudioMessage incrustado.')\n        }\n        const checkedAudio = proto.Message.AudioMessage.decode(embeddedBytes)\n        if (!checkedAudio?.fileSha256 || !(checkedAudio.directPath || checkedAudio.url)) {\n            throw new Error('El audio del canal no incluye SHA-256 y ruta multimedia válidos.')\n        }\n        console.log('[stickercanal][WIRE-OK]', {\n            canal: chat,\n            perfil: sock.botProfileId || 'main',\n            audioRuta: Boolean(checkedAudio.directPath),\n            audioUrl: Boolean(checkedAudio.url),\n            audioSha: Boolean(checkedAudio.fileSha256),\n            audioMediaKey: Boolean(checkedAudio.mediaKey)\n        })\n" + '\n' + anchor)
    updated = updated.slice(0, relayStart) + relay + updated.slice(relayEnd)

    const temp = target + '.fix.tmp.js'
    fs.writeFileSync(temp, updated)
    const checked = cp.spawnSync(process.execPath, ['--check', temp], { encoding: 'utf8' })
    if (checked.status !== 0) {
        fs.rmSync(temp, { force: true })
        throw new Error('Falló la verificación de sintaxis:\n' + (checked.stderr || checked.stdout))
    }
    const backup = target + '.backup_' + new Date().toISOString().replace(/[:.]/g, '-')
    fs.copyFileSync(target, backup)
    fs.renameSync(temp, target)
    console.log('Corrección instalada. Archivo:', target)
    console.log('Respaldo original:', backup)
    console.log('Validado con node --check. Reinicia el bot y revisa [OPUS-OK] y [WIRE-OK].')
} catch (error) {
    console.error('No se hicieron cambios:', error.message)
    process.exitCode = 1
}
