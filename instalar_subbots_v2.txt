'use strict'
// Run this file with cwd set to the KennyBot V2 repository root.

const fs = require('node:fs')

const path = require('node:path')

const cp = require('node:child_process')

const root = process.cwd()

const indexFile = path.join(root, 'index.js')

const source = path.join(__dirname, 'src', 'system', 'privateSubbots.js')

const target = path.join(root, 'src', 'system', 'privateSubbots.js')

function assert(condition, message) {

    if (!condition) {
        throw Error('No se instaló: ' + message)
    }

}
assert(fs.existsSync(indexFile), 'Abre PowerShell en la carpeta de KennyBot V2 (donde está index.js).')
assert(fs.existsSync(source), 'Falta src/system/privateSubbots.js del ZIP.')

let original = fs.readFileSync(indexFile, 'utf8')

const oldModule = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
assert(!original.includes('KENNY_PUBLIC_SUBBOTS_V2'), 'El hook V2 ya está instalado; si necesitas actualizar, conserva una copia y compara los archivos.')

const hasV1 = original.includes('KENNY_PRIVATE_SUBBOTS_V1') && original.includes('privateSubbots.handle({ sock, msg })')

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

    // Preparar las carpetas y los archivos temporales.
    fs.mkdirSync(path.dirname(target), { recursive: true })

    fs.writeFileSync(tmpIndex, revised)
    fs.copyFileSync(source, tmpModule)

    // Comprobar los archivos antes de reemplazar el proyecto.
    testCheck(tmpIndex)
    testCheck(tmpModule)

    // Guardar copias de seguridad de los archivos originales.
    fs.copyFileSync(indexFile, backupIndex)

    if (oldModule !== null) {
        fs.copyFileSync(target, backupModule)
    }

    // Instalar los archivos validados.
    fs.renameSync(tmpModule, target)
    fs.renameSync(tmpIndex, indexFile)

    // Evitar que las credenciales de los subbots lleguen a GitHub.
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

    console.log(
        '✅ Subbots V2 instalados ' +
        (hasV1 ? '(actualización de V1)' : '(instalación nueva)')
    )

    console.log('✅ Respaldos de archivos originales creados.')
    console.log('✅ Sintaxis verificada. QR requiere: npm install qrcode')

    if (hasV1) {
        console.log(
            '⚠️ Las sesiones V1 no se importan automáticamente; ' +
            'se conservan sus archivos privados sin modificar.'
        )
    }

} catch (e) {

    // Limpiar solamente los temporales si falla el instalador.
    for (const name of [tmpIndex, tmpModule]) {

        try {
            fs.unlinkSync(name)
        } catch (_) {
            // Es seguro ignorar archivos temporales inexistentes.
        }

    }

    throw e

}
