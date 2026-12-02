'use strict'

const assert = require('node:assert/strict')

const fs = require('node:fs')

const os = require('node:os')

const path = require('node:path')

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kenny-subbots-v2-test-'))

const original = process.cwd()

process.chdir(folder)

const { makeManager } = require('../src/system/privateSubbots')

const sent = []

const sock = { user: { id: '50933490758:4@s.whatsapp.net' }, sendMessage: async (_jid, obj) => { sent.push(obj); return {} } }

const manager = makeManager({ settings: { ownerNumber: ['50933490758'], bots: { main: {} } }, logger: console })

const msg = (phone, text) => ({ key: { remoteJid: phone + '@s.whatsapp.net', fromMe: false }, message: { conversation: text } })

    ; (async () =>
    {
        assert.equal(await manager.handle({ sock, msg: msg('521111111111', '.subbot') }), true)

        assert.match(sent.at(-1).text, /Código QR/)

        await manager.handle({ sock, msg: msg('521111111111', '1') })

        assert.match(sent.at(-1).text, /número/)

        assert.equal(await manager.handle({ sock, msg: msg('521111111111', 'CANCELAR') }), true)

        assert.equal(await manager.handle({ sock, msg: msg('521111111111', '.delsubbot') }), true)

        assert.match(sent.at(-1).text, /No tienes subbots/)

        const dbpath = path.join(folder, 'database/subbots-v2.json')

        fs.mkdirSync(path.dirname(dbpath), { recursive: true })

        fs.writeFileSync(dbpath, JSON.stringify({
            version: 2, sessions: [
                { id: 'aaaaaaaaaaaaaaaa', owner: '521111111111', mode: 'qr', alias: 'Prueba A' },
                { id: 'bbbbbbbbbbbbbbbb', owner: '521222222222', mode: 'qr', alias: 'Prueba B' }

            ]
        }))

        await manager.handle({ sock, msg: msg('521111111111', '.listsubbot') })

        assert.match(sent.at(-1).text, /Prueba A/)

        assert.doesNotMatch(sent.at(-1).text, /Prueba B/)

        await manager.handle({ sock, msg: msg('521111111111', '.delsubbot all') })

        assert.match(sent.at(-1).text, /exclusivo/)

        await manager.handle({ sock, msg: msg('521111111111', '.delsubbot') })

        assert.match(sent.at(-1).text, /Prueba A/)

        assert.doesNotMatch(sent.at(-1).text, /Prueba B/)

        await manager.handle({ sock, msg: msg('521111111111', '1') })

        assert.match(sent.at(-1).text, /¿Desvincular/)

        await manager.handle({ sock, msg: msg('521111111111', 'SI') })

        assert.deepEqual(JSON.parse(fs.readFileSync(dbpath, 'utf8')).sessions.map(s => s.id), ['bbbbbbbbbbbbbbbb'])

        await manager.handle({ sock, msg: msg('50933490758', '.delsubbot all') })

        assert.match(sent.at(-1).text, /ELIMINAR TODOS/)

        await manager.handle({ sock, msg: msg('50933490758', 'ELIMINAR TODOS') })

        assert.equal(JSON.parse(fs.readFileSync(dbpath, 'utf8')).sessions.length, 0)

        await manager.shutdown()

        console.log('✅ V2: menú, privacidad, selección, confirmación, all y eliminación — OK')
    })().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => process.chdir(original))
