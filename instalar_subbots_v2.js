const fs = require('node:fs')

const path = require('node:path')

const cp = require('node:child_process')

const root = process.cwd()

const indexFile = path.join(root, 'index.js')

const source = path.join(__dirname, 'src', 'system', 'privateSubbots.js')

const target = path.join(root, 'src', 'system', 'privateSubbots.js')

// ─────────────────────────────────────────────────────────────
//  KennyBot · Subbots
// ─────────────────────────────────────────────────────────────

const ANSI = { reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m' }

const COLOR_ENABLED = Boolean(process.stdout && process.stdout.isTTY) && !process.env.NO_COLOR

const colorize = (code, text) => COLOR_ENABLED ? `${code}${text}${ANSI.reset}` : text

const timestamp = () => new Date().toLocaleTimeString('es-MX', { hour12: false })

const ICON = { ok: '✅', error: '❌', warn: '⚠️', info: 'ℹ️', lock: '🔒' }

function step(text, kind = 'info') {
    const color = kind === 'ok' ? ANSI.green : kind === 'error' ? ANSI.red : kind === 'warn' ? ANSI.yellow : ANSI.cyan
    const icon = ICON[kind] || ICON.info
    console.log(colorize(color, `${colorize(ANSI.dim, '[' + timestamp() + ']')} ${icon} ${text}`))
}

function banner() {
    const title = ' KennyBot V2 · Instalador de Subbots Privados V2 '
    const width = Math.max(50, title.length + 2)
    const top = '┌' + '─'.repeat(width) + '┐'
    const mid = '│' + colorize(ANSI.bold, title.padEnd(width)) + '│'
    const bottom = '└' + '─'.repeat(width) + '┘'
    console.log(colorize(ANSI.magenta, [top, mid, bottom].join('\n')))
}

banner()

function assert(condition, message) {

    if (!condition) {
        throw Error('No se instaló: ' + message)
    }

}
assert(fs.existsSync(indexFile), 'Abre PowerShell en la carpeta de KennyBot V2 (donde está index.js).')
assert(fs.existsSync(source), 'Falta src/system/privateSubbots.js del ZIP.')

step('Archivos base encontrados, preparando instalación…')

let original = fs.readFileSync(indexFile, 'utf8')

const oldModule = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
assert(!original.includes('KENNY_PUBLIC_SUBBOTS_V2'), 'El hook V2 ya está instalado; si necesitas actualizar, conserva una copia y compara los archivos.')

const hasV1 = original.includes('KENNY_PRIVATE_SUBBOTS_V1') && original.includes('privateSubbots.handle({ sock, msg })')

step(hasV1 ? 'Instalación V1 previa detectada, se actualizará a V2…' : 'Instalación nueva de Subbots V2…')

let revised = original
if (!hasV1)
{
    const anchors = {
        imports: "const messagesEvent = require('./eventos/messages');",
        socket: "const { patchSocket } = require('./src/system/socketManager');",
        handler: "const soundStickerHandled = await soundSticker.consumeAudio(sock, msg, String(msg.key.remoteJid).replace(/:\\d+@/, '@'));",
        close: "logger.info('Cerrando KennyBot...');"
    }
    for (const [name, val] of Object.entries(anchors)) assert(revised.includes(val), `Tu index.js difiere del revisado (ancla ${name}). No se modificó nada.`)
    assert(revised.includes('bootstrap();'), 'No se encontró la llamada bootstrap().')
    revised = revised.replace(anchors.imports, anchors.imports + "\n// KENNY_PUBLIC_SUBBOTS_V2\nconst { makeManager: makePrivateSubbotManager } = require('./src/system/privateSubbots');")
    revised = revised.replace(anchors.socket, anchors.socket + `\n\nconst privateSubbots = makePrivateSubbotManager({\n    makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, fetchLatestWaWebVersion,\n    DisconnectReason, P, patchSocket, messagesEvent, soundSticker, settings, logger\n});`)
    revised = revised.replace(anchors.handler, "if (await privateSubbots.handle({ sock, msg })) return;\n                " + anchors.handler)
    revised = revised.replace(anchors.close, anchors.close + "\n    await privateSubbots.shutdown();")
    const pos = revised.lastIndexOf('bootstrap();')
    revised = revised.slice(0, pos) + "privateSubbots.startAuthorized().catch(error => logger.error('[subbot] Restauración: ' + error.message));\n\n" + revised.slice(pos)
}

const suffix = new Date().toISOString().replace(/[:.]/g, '-')

const backupIndex = indexFile + '.backup-subbots-v2-' + suffix

const backupModule = target + '.backup-subbots-v2-' + suffix

const tmpIndex = indexFile + '.subbots-v2.tmp.js'

const tmpModule = target + '.subbots-v2.tmp.js'

const testCheck = file => {
    const r = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })

    assert(r.status === 0, 'Sintaxis inválida en ' + path.basename(file) + ': ' + r.stderr)

}
try {

    step('Escribiendo archivos temporales y validando sintaxis…')

    
    fs.mkdirSync(path.dirname(target), { recursive: true })

    fs.writeFileSync(tmpIndex, revised)
    fs.copyFileSync(source, tmpModule)

   
    testCheck(tmpIndex)
    testCheck(tmpModule)

    step('Creando respaldos de los archivos originales…')

    
    fs.copyFileSync(indexFile, backupIndex)

    if (oldModule !== null) {
        fs.copyFileSync(target, backupModule)
    }

    
    fs.renameSync(tmpModule, target)
    fs.renameSync(tmpIndex, indexFile)

    
    const gitignore = path.join(root, '.gitignore')

    const oldIgnore = fs.existsSync(gitignore)
        ? fs.readFileSync(gitignore, 'utf8')
        : ''

    const excluded = [
        'sessions/private-subbots/',
        'sessions/private-subbots-v2/',
        'database/private-subbots.json',
        'database/subbots-v2.json'
    ]

    const absent = excluded.filter(
        line => !oldIgnore.split(/\r?\n/).includes(line)
    )

    if (absent.length) {

        fs.appendFileSync(
            gitignore,
            '\n# Credenciales y datos de subbots (NO subir a GitHub)\n' +
            absent.join('\n') + '\n'
        )

    }

    console.log(colorize(ANSI.dim, '─'.repeat(52)))

    step(
        'Subbots V2 instalados ' +
        (hasV1 ? '(actualización de V1)' : '(instalación nueva)'),
        'ok'
    )

    step('Respaldos de archivos originales creados.', 'ok')
    step('Sintaxis verificada. QR requiere: npm install qrcode', 'ok')

    if (hasV1) {
        step(
            'Las sesiones V1 no se importan automáticamente; ' +
            'se conservan sus archivos privados sin modificar.',
            'warn'
        )
    }

    console.log(colorize(ANSI.dim, '─'.repeat(52)))

} catch (e) {

    
    for (const name of [tmpIndex, tmpModule]) {

        try {
            fs.unlinkSync(name)
        } catch (_) {
           
        }

    }

    step('La instalación se detuvo: ' + e.message, 'error')

    throw e

}