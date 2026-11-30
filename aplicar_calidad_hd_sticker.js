'use strict'
// KennyBot V2: parche de calidad / fluidez del editor, sin tocar la lógica de audio/canales.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')

const root = process.cwd()
const corePath = path.join(root, 'src', 'system', 'soundStickerCore.js')
const editorPath = path.join(root, 'src', 'system', 'soundStickerEditor.js')
const files = [corePath, editorPath]
const MARK = 'KENNY_HD_ADAPTIVE_V1'

function replaceBetween(text, before, after, replacement, label) {
    const a = text.indexOf(before)
    if (a < 0) throw new Error(`No encontré inicio de ${label}. No se alteró el proyecto.`)
    const b = text.indexOf(after, a + before.length)
    if (b < 0) throw new Error(`No encontré final de ${label}. No se alteró el proyecto.`)
    return text.slice(0, a) + replacement.trimEnd() + '\n\n' + text.slice(b)
}

const optimized = String.raw`// KENNY_HD_ADAPTIVE_V1 — compresión adaptativa, prioriza fluidez y buena imagen.
// Cada prueba usa los segundos completos del fragmento seleccionado.
function videoFilter(preset, fit, framing = {}, effect = 'none') {
    const side = preset.side || 512
    const fps = preset.fps || 20
    const pre = 'fps=' + fps + ','
    const gray = effect === 'bn' ? ',hue=s=0' : ''
    const finish = ',setsar=1,format=yuva420p' + gray

    if (fit === 'manual' || fit === 'recorte') {
        const zoom = Math.min(3, Math.max(1, Number(framing.zoom) || 1))
        const x = Math.min(1, Math.max(0, Number(framing.x) || 0.5))
        const y = Math.min(1, Math.max(0, Number(framing.y) || 0.5))
        const width = Math.ceil(side * zoom / 2) * 2
        return pre +
            'scale=' + width + ':' + width + ':force_original_aspect_ratio=increase:flags=lanczos,' +
            'crop=' + side + ':' + side + ':(iw-' + side + ')*' + x.toFixed(4) + ':(ih-' + side + ')*' + y.toFixed(4) +
            finish
    }
    if (fit === 'completo' || fit === 'margenes') {
        return pre +
            'scale=' + side + ':' + side + ':force_original_aspect_ratio=decrease:flags=lanczos,' +
            'pad=' + side + ':' + side + ':(ow-iw)/2:(oh-ih)/2:color=black' +
            finish
    }
    return pre + 'scale=' + side + ':' + side + ':flags=lanczos' + finish
}

async function makeWebp(video, out, seconds, startAt = 0, fit = 'cuadrado', framing = {}, effect = 'none') {
    // Los candidatos NO descienden a 4 o 6 FPS. Se reduce primero la compresión
    // y, cuando hace falta, la resolución; 12 FPS es el mínimo aceptado.
    // No podemos prometer HD real: WhatsApp/WebP imponen un límite de bytes.
    const candidates = [
        { fps: 24, side: 512, q: 76 },
        { fps: 24, side: 512, q: 52 },
        { fps: 20, side: 512, q: 58 },
        { fps: 20, side: 448, q: 55 },
        { fps: 20, side: 384, q: 48 },
        { fps: 16, side: 448, q: 52 },
        { fps: 16, side: 384, q: 48 },
        { fps: 16, side: 320, q: 44 },
        { fps: 12, side: 384, q: 42 },
        { fps: 12, side: 320, q: 36 }
    ]
    let smallest = Infinity
    for (const [index, preset] of candidates.entries()) {
        const filter = videoFilter(preset, fit, framing, effect)
        await callProgram(
            FFMPEG,
            [
                '-hide_banner', '-loglevel', 'error', '-y',
                '-ss', Number(startAt).toFixed(3),
                '-i', video,
                '-t', Number(seconds).toFixed(3),
                '-an', '-map', '0:v:0',
                '-vf', filter,
                '-c:v', 'libwebp_anim',
                '-lossless', '0',
                '-preset', 'picture',
                '-q:v', String(preset.q),
                '-compression_level', '6',
                '-loop', '0',
                out
            ],
            90000
        )
        const stat = await fsp.stat(out)
        smallest = Math.min(smallest, stat.size)
        console.log('[StickerHD] Prueba ' + (index + 1) + '/' + candidates.length +
            ': ' + preset.side + 'px, ' + preset.fps + 'fps, q=' + preset.q +
            ', ' + Math.round(stat.size / 1024) + ' KiB')
        if (stat.size > 0 && stat.size <= MAX_OUTPUT) {
            console.log('[StickerHD] Elegido: ' + preset.side + 'px, ' + preset.fps + 'fps')
            return
        }
    }
    throw new Error(
        'El fragmento no cabe en ' + Math.round(MAX_OUTPUT / 1024) +
        ' KiB manteniendo al menos 12 FPS y buena calidad. ' +
        'El mínimo probado fue ' + Math.round(smallest / 1024) +
        ' KiB. No se generó un sticker trabado de 4 FPS.'
    )
}
`

function modifyCore(source) {
    if (source.includes(MARK)) return { body: source, changed: false }
    let out = replaceBetween(source, 'function videoFilter(', 'async function makeOgg(', optimized, 'videoFilter/makeWebp')
    const oldCall = /await makeWebp\(\s*visual,\s*webp,\s*seconds,\s*startAt,\s*options\.fit\s*\|\|\s*'cuadrado',\s*options\.framing\s*\|\|\s*\{\}\s*\)/m
    if (!oldCall.test(out)) throw new Error('No encontré la llamada makeWebp en makeAndSend; no modifiqué archivos.')
    out = out.replace(oldCall, `await makeWebp(\n                visual, webp, seconds, startAt,\n                options.fit || 'cuadrado',\n                options.framing || {},\n                options.effect || 'none'\n            )`)
    return { body: out, changed: true }
}

function modifyEditor(source) {
    let out = source
    const matches = /framing:\s*\{\s*zoom,\s*x,\s*y\s*\}/g
    if (!matches.test(out)) throw new Error('No encontré framing en soundStickerEditor.js; no modifiqué archivos.')
    out = out.replace(matches, `framing: { zoom, x, y },\n                        effect: settings.effect === 'bn' ? 'bn' : 'none'`)
    // La vista previa también debe tener buena fluidez (no modifica el archivo fuente).
    out = out.replace("'-vf', 'fps=15,scale=640:640:force_original_aspect_ratio=decrease:flags=fast_bilinear,format=yuv420p'", "'-vf', 'fps=24,scale=640:640:force_original_aspect_ratio=decrease:flags=bicubic,format=yuv420p'")
    out = out.replace("'-crf', '30'", "'-crf', '24'")
    return { body: out, changed: out !== source }
}

function checkSyntax(code, filename) {
    // node --check with stdin must be expressed explicitly
    const q = cp.spawnSync(process.execPath, ['--check', '-'], { input: code, encoding: 'utf8' })
    if (q.status !== 0) throw new Error(`Falló node --check para ${filename}: ${q.stderr}`)
}

try {
    for (const file of files) if (!fs.existsSync(file)) throw new Error('No existe: ' + file)
    const src = files.map(file => fs.readFileSync(file, 'utf8'))
    if (src[0].includes(MARK)) {
        console.log('✅ El parche HD ya está aplicado en soundStickerCore.js. No se reemplazó nada.')
        process.exit(0)
    }
    const a = modifyCore(src[0]); const b = modifyEditor(src[1])
    checkSyntax(a.body, files[0]); checkSyntax(b.body, files[1])
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    files.forEach((file, i) => {
        const backup = file + '.antes-HD-' + stamp + '.bak'
        fs.copyFileSync(file, backup)
        console.log('📁 Respaldo:', backup)
        fs.writeFileSync(file, i === 0 ? a.body : b.body, 'utf8')
    })
    console.log('✅ Parche HD instalado. Audio, protobuf, envío a canales y re-subida no fueron alterados.')
    console.log('Reinicia KennyBot y prueba un video nuevo. Revisa los logs [StickerHD].')
} catch (err) {
    console.error('❌', err.message)
    process.exitCode = 1
}
