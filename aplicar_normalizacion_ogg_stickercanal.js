'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd()
const target = path.join(root, 'src', 'system', 'soundStickerCore.js')
const marker = '// KENNYBOT_AUDIO_OGG_NORMALIZER_V1'
const before = `    const ogg = await downloadLimited(audio, 'audio', 15 * 1024 * 1024)
    if (ogg.toString('ascii', 0, 4) !== 'OggS') {
        throw new Error('El audio recibido no es un OGG válido.')
    }`
const after = `    // KENNYBOT_AUDIO_OGG_NORMALIZER_V1
    // Los stickers de terceros pueden traer audio en otro contenedor.
    // Solo se convierte cuando el archivo descargado no es OGG.
    let ogg = await downloadLimited(audio, 'audio', 15 * 1024 * 1024)
    if (ogg.toString('ascii', 0, 4) !== 'OggS') {
        const rawHeader = ogg.subarray(0, 16).toString('hex')
        const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kennybot-ogg-'))
        try {
            const sourceFile = path.join(tempDir, 'received-audio.bin')
            const oggFile = path.join(tempDir, 'normalized-audio.ogg')
            await fsp.writeFile(sourceFile, ogg)
            console.log('[stickercanal] Audio de terceros con otro contenedor; intentando convertir a OGG/Opus', {
                mimetype: audio.mimetype || 'desconocido',
                bytes: ogg.length,
                encabezadoHex: rawHeader
            })
            try {
                await callProgram(FFMPEG, [
                    '-hide_banner', '-loglevel', 'error', '-y',
                    '-i', sourceFile,
                    '-map', '0:a:0', '-vn',
                    '-c:a', 'libopus', '-b:a', '48k', '-ac', '1', '-ar', '48000',
                    '-map_metadata', '-1',
                    '-f', 'ogg', oggFile
                ], 90000)
            } catch (error) {
                throw new Error(
                    'El audio recibido no se pudo convertir a OGG/Opus. ' +
                    'Formato declarado: ' + (audio.mimetype || 'desconocido') +
                    '; encabezado: ' + rawHeader + '. FFmpeg: ' + error.message
                )
            }
            ogg = await fsp.readFile(oggFile)
            if (!ogg.length || ogg.length > 15 * 1024 * 1024 ||
                ogg.toString('ascii', 0, 4) !== 'OggS') {
                throw new Error('La conversión no produjo un OGG válido dentro del límite de 15 MB.')
            }
            console.log('[stickercanal] Audio normalizado correctamente', { bytes: ogg.length })
        } finally {
            await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {})
        }
    }`
try {
  if (!fs.existsSync(target)) throw new Error('No se encontró: ' + target)
  const original = fs.readFileSync(target, 'utf8')
  if (original.includes(marker)) {
    console.log('El parche ya está aplicado. Reinicia KennyBot si no lo hiciste.'); process.exit(0)
  }
  if (!original.includes('// KENNYBOT_REUPLOAD_NEWSLETTER_V2')) {
    throw new Error('No se detectó el parche de re-subida esperado. No se modificó ningún archivo.')
  }
  const count = original.split(before).length - 1
  if (count !== 1) throw new Error('El bloque de validación OGG no coincide exactamente (encontrados: ' + count + '). No se modificó nada.')
  const updated = original.replace(before, after)
  const tmpCheck = target + '.check-' + process.pid + '.js'
  fs.writeFileSync(tmpCheck, updated, 'utf8')
  try { execFileSync(process.execPath, ['--check', tmpCheck], { stdio: 'pipe' }) }
  finally { fs.rmSync(tmpCheck, {force:true}) }
  const backup = target + '.backup-ogg-' + new Date().toISOString().replace(/[:.]/g, '-')
  fs.copyFileSync(target, backup)
  fs.writeFileSync(target, updated, 'utf8')
  console.log('✅ Parche OGG instalado. Respaldo: ' + backup)
  console.log('✅ Únicamente se modificó la normalización del audio al publicar en canales.')
} catch (error) {
  console.error('❌ No se aplicó el parche:', error.message)
  process.exitCode = 1
}
