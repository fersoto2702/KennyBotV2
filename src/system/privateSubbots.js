'use strict'
// KennyBot V2 subbots v2: public opt-in, isolated credentials per session.

const fs = require('node:fs')

const fsp = require('node:fs/promises')

const path = require('node:path')

const crypto = require('node:crypto')

const ROOT = process.cwd()

const DB = path.join(ROOT, 'database', 'subbots-v2.json')

const ROOT_AUTH = path.join(ROOT, 'sessions', 'private-subbots-v2')

const PREFIXES = new Set(['.', '/', '#'])

const SESSION_WAIT_MS = 120000

const CHOICE_WAIT_MS = 120000

const RETRY_MS = 20000

const MAX_RETRY_MS = 300000

const QR_MIN_GAP_MS = 12000

const ANSI = { reset: '\x1b[0m', dim: '\x1b[2m', cyan: '\x1b[36m', yellow: '\x1b[33m', red: '\x1b[31m', green: '\x1b[32m' }

const COLOR_ENABLED = Boolean(process.stdout && process.stdout.isTTY) && !process.env.NO_COLOR

const colorize = (code, text) => COLOR_ENABLED ? `${code}${text}${ANSI.reset}` : text

const stamp = () => new Date().toLocaleTimeString('es-MX', { hour12: false })

const DIVIDER = '━━━━━━━━━━━━━━━━━━━━'

const mask = s => String(s || '').replace(/\d(?=\d{4})/g, '•')

const digits = v => String(v || '').replace(/\D/g, '')

const jidPhone = j => String(j || '').replace(/:\d+@/, '@').split('@')[0]

const isPhone = s => /^\d{8,15}$/.test(String(s || ''))

const modeIcon = mode => mode === 'qr' ? '📷' : '🔑'

function unwrap(message)
{
    let m = message || {}

    for (let i = 0; i < 8; i++)
    {
        const next = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.documentWithCaptionMessage?.message

        if (!next)
        {
            break
        }
        m = next
    }
    return m
}

function body(message)
{
    const m = unwrap(message)

    return String(m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || '').trim()
}

function commandOf(message)
{
    const s = body(message)

    if (!PREFIXES.has(s[0]))
    {
        return null
    }
    const parts = s.slice(1).trim().split(/\s+/).filter(Boolean)

    if (!parts.length)
    {
        return null
    }
    const cmd = parts.shift().toLowerCase()

    if (!['subbot', 'delsubbot', 'listsubbot'].includes(cmd))
    {
        return null
    }
    return { cmd, args: parts }
}

function identity(msg, sock)
{
    const k = msg?.key || {}

    const jid = k.fromMe ? sock.user?.id : (k.remoteJid?.endsWith('@g.us') ? (k.participantAlt || k.participant || msg.participant) : k.remoteJid)

    if (!jid || !String(jid).endsWith('@s.whatsapp.net'))
    {
        return null
    }
    const num = digits(jidPhone(jid))

    return isPhone(num) ? num : null
}

function validateDb(data)
{
    if (!data || typeof data !== 'object' || !Array.isArray(data.sessions))
    {
        throw Error('Estructura de sesiones inválida')
    }
    for (const s of data.sessions)
    {
        if (!/^[a-f0-9]{16}$/.test(s.id) || !isPhone(s.owner) || !['qr', 'code'].includes(s.mode))
        {
            throw Error('Entrada de sesión inválida')
        }
    }
    return data
}

function readDb()
{
    try { return validateDb(JSON.parse(fs.readFileSync(DB, 'utf8'))) }
    catch (e)
    {
        if (e.code === 'ENOENT')
        {
            return { version: 2, sessions: [] }
        }
        throw Error('Error al leer database/subbots-v2.json: ' + e.message)
    }
}

async function saveDb(db)
{
    validateDb(db)

    await fsp.mkdir(path.dirname(DB), { recursive: true, mode: 0o700 })

    const tmp = DB + '.' + crypto.randomBytes(4).toString('hex') + '.tmp'

    await fsp.writeFile(tmp, JSON.stringify(db, null, 2) + '\n', { mode: 0o600 })

    await fsp.rename(tmp, DB)
}

function makeManager(deps)
{
    const { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion,
        fetchLatestWaWebVersion, DisconnectReason, P, patchSocket, messagesEvent,
        soundSticker, settings = {}, logger = console } = deps

    const connected = new Map()

    const pending = new Map()

    const pendingPair = new Set()

    const owners = new Set((Array.isArray(settings.ownerNumber) ? settings.ownerNumber : [settings.ownerNumber]).map(digits).filter(isPhone))

    let closing = false

    let writeQueue = Promise.resolve()

    function log(level, text)
    {
        const color = level === 'error' ? ANSI.red : level === 'warn' ? ANSI.yellow : ANSI.green

        const icon = level === 'error' ? '❌' : level === 'warn' ? '⚠️' : '✅'

        logger?.[level]?.(colorize(color, `${colorize(ANSI.dim, '[' + stamp() + ']')} ${icon} ${text}`))
    }
    function updateDb(fn)
    {
        const work = writeQueue.then(async () =>
        {
            const data = readDb()

            const result = await fn(data)

            await saveDb(data)

            return result
        })

        writeQueue = work.catch(() => { })

        return work
    }
    function dirFor(id)
    {
        if (!/^[a-f0-9]{16}$/.test(id))
        {
            throw Error('Id de sesión inválido')
        }
        return path.join(ROOT_AUTH, id)
    }
    function stateLabel(id)
    {
        const s = connected.get(id)

        if (s?.online)
        {
            return '🟢 Conectado'
        }
        if (s?.starting)
        {
            return '🟡 Vinculando / conectando'
        }
        return '🔴 Desconectado'
    }
    function displayList(list, admin)
    {
        if (!list.length)
        {
            return `🤖 *KENNYBOT V2 · SUBBOTS*\n${DIVIDER}\n\nNo hay subbots registrados.`
        }
        return `🤖 *KENNYBOT V2 · SUBBOTS*\n${DIVIDER}\n\n` + list.map((s, i) =>
            `${i + 1}. ${modeIcon(s.mode)} ${s.alias || 'Subbot'} · ${stateLabel(s.id)}${admin ? '\n   Dueño: ' + mask(s.owner) : ''}\n   ID: \`${s.id.slice(0, 8)}\``

        ).join('\n\n') + `\n\n${DIVIDER}\nTotal: ${list.length}`
    }
    async function say(sock, chat, msg, text) { await sock.sendMessage(chat, { text }, { quoted: msg }) }

    async function stop(id, logout = false)
    {
        const s = connected.get(id)

        if (s)
        {
            connected.delete(id)

            s.stopped = true

            clearTimeout(s.retry)

            try { if (logout && s.sock?.logout) await s.sock.logout() } catch (e) { log('warn', '[subbot] logout: ' + e.message) }

            try { s.sock?.end?.(new Error('Subbot detenido')) } catch (_) { }
        }
    }
    async function removeSession(id)
    {
        await stop(id, true)

        await updateDb(db => { db.sessions = db.sessions.filter(x => x.id !== id) })

        await fsp.rm(dirFor(id), { recursive: true, force: true })
    }
    async function sendQr(onQr, qr)
    {
        let qrcode

        try { qrcode = require('qrcode') }
        catch { throw Error('Para vinculación por QR instala la dependencia: npm install qrcode') }

        const png = await qrcode.toBuffer(qr, { type: 'png', margin: 2, width: 480, errorCorrectionLevel: 'M' })

        await onQr(png)
    }
    async function connect(record, delivery = {})
    {
        if (closing)
        {
            throw Error('El bot se está cerrando')
        }
        const previous = connected.get(record.id)

        if (previous && (previous.starting || previous.online))
        {
            throw Error('Esta sesión ya se está vinculando o está conectada')
        }
        if (previous)
        {
            await stop(record.id)
        }
        const state = { id: record.id, sock: null, starting: true, online: false, stopped: false, retries: 0, retry: null, qrSent: 0 }

        connected.set(record.id, state)

        const launch = async (initial = false) =>
        {
            if (closing || state.stopped || connected.get(record.id) !== state)
            {
                return
            }
            state.starting = true

            let creds

            try
            {
                const authFolder = dirFor(record.id)

                await fsp.mkdir(authFolder, { recursive: true, mode: 0o700 })

                const auth = await useMultiFileAuthState(authFolder)

                creds = auth.state.creds

                let version

                try
                {
                    const web = await fetchLatestWaWebVersion?.()

                    if (!Array.isArray(web?.version) || web.version.length !== 3 || web.error)
                    {
                        throw Error('No hay versión Web')
                    }
                    version = web.version
                } catch { version = (await fetchLatestBaileysVersion()).version }

                const options = {
                    auth: auth.state, version, logger: P({ level: 'silent' }), printQRInTerminal: false,
                    browser: ['Ubuntu', 'Chrome', '20.0.04'], markOnlineOnConnect: false,
                    syncFullHistory: false, connectTimeoutMs: 60000, keepAliveIntervalMs: 30000
                }
                const sock = patchSocket(makeWASocket(options))

                const main = settings.bots?.main || {}

                sock.botProfile = {
                    ...main, id: 'subbot-' + record.id, name: 'KennyBot Subbot',
                    authFolder, menuStyle: 'default', globalRoleSync: false,
                    restrictedToGoldenEmpire: false, allowedGroups: []
                }
                sock.botProfileId = sock.botProfile.id

                state.sock = sock

                sock.ev.on('creds.update', auth.saveCreds)

                sock.ev.on('messages.upsert', async ({ messages }) =>
                {
                    if (closing || state.stopped || connected.get(record.id) !== state)
                    {
                        return
                    }
                    for (const msg of messages || [])
                    {
                        if (!msg?.message || !msg.key?.remoteJid || msg.key.remoteJid === 'status@broadcast')
                        {
                            continue
                        }
                        try
                        {
                            // Commands to manage subbots only work in the two main profiles.
                            if (commandOf(msg.message))
                            {
                                continue
                            }
                            if (await soundSticker.consumeAudio(sock, msg, String(msg.key.remoteJid).replace(/:\d+@/, '@')))
                            {
                                continue
                            }
                            await messagesEvent(sock, [msg])
                        } catch (e) { log('error', '[subbot] Mensaje: ' + e.message) }
                    }
                })

                let requested = false

                sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) =>
                {
                    if (closing || state.stopped || connected.get(record.id) !== state || state.sock !== sock)
                    {
                        return
                    }
                    if (qr && initial && record.mode === 'qr' && Date.now() - state.qrSent > QR_MIN_GAP_MS && !auth.state.creds.registered)
                    {
                        state.qrSent = Date.now()

                        try { await sendQr(delivery.qr, qr) } catch (e) { log('warn', '[subbot] QR: ' + e.message); await delivery.error?.(e.message) }
                    }
                    if (connection === 'connecting' && initial && record.mode === 'code' && !auth.state.creds.registered && !requested)
                    {
                        requested = true

                        setTimeout(async () =>
                        {
                            if (state.stopped || connected.get(record.id) !== state)
                            {
                                return
                            }
                            try { const code = await sock.requestPairingCode(record.phone); await delivery.code?.(code) }
                            catch (e) { await delivery.error?.('No se pudo generar código: ' + e.message) }
                        }, 2500).unref?.()
                    }
                    if (connection === 'open')
                    {
                        state.online = true; state.starting = false; state.retries = 0

                        log('info', '[subbot] Conectado: ' + record.id.slice(0, 8))
                    } else if (connection === 'close')
                    {
                        state.online = false; state.starting = false

                        const code = lastDisconnect?.error?.output?.statusCode

                        if (code === DisconnectReason?.loggedOut || code === 401)
                        {
                            await stop(record.id)

                            log('warn', '[subbot] Sesión desconectada; requiere nueva vinculación: ' + record.id.slice(0, 8))

                            return
                        }
                        if (initial && !auth.state.creds.registered)
                        {
                            await stop(record.id)

                            await delivery.error?.('No se completó la vinculación; vuelve a usar .subbot.')

                            return
                        }
                        state.retries++

                        const delay = Math.min(MAX_RETRY_MS, RETRY_MS * Math.pow(2, Math.min(state.retries - 1, 4)))

                        clearTimeout(state.retry)

                        state.retry = setTimeout(() => launch(false).catch(e => log('error', '[subbot] Reconexión: ' + e.message)), delay)

                        state.retry.unref?.()
                    }
                })
            } catch (e)
            {
                state.starting = false

                if (initial)
                {
                    await stop(record.id)

                    throw e
                }
                state.retries++

                const delay = Math.min(MAX_RETRY_MS, RETRY_MS * Math.pow(2, Math.min(state.retries - 1, 4)))

                state.retry = setTimeout(() => launch(false).catch(err => log('error', '[subbot] Reconexión: ' + err.message)), delay)

                state.retry.unref?.()

                log('error', '[subbot] Conexión: ' + e.message)
            }
        }
        await launch(true)
    }
    function setPending(sender, value) { pending.set(sender, { ...value, until: Date.now() + CHOICE_WAIT_MS }) }

    function getPending(sender)
    {
        const p = pending.get(sender)

        if (p && p.until > Date.now())
        {
            return p
        }
        pending.delete(sender)

        return null
    }
    async function handle({ sock, msg })
    {
        const cmd = commandOf(msg.message)

        const chat = msg.key?.remoteJid || ''

        const who = identity(msg, sock)

        if (!cmd && !(who && getPending(who)))
        {
            return false
        }
        if (!chat.endsWith('@s.whatsapp.net'))
        {
            if (cmd)
            {
                await say(sock, chat, msg, '🔒 Por seguridad, usa estos comandos en un chat privado con KennyBot.')
            }
            return Boolean(cmd)
        }
        if (!who)
        {
            await say(sock, chat, msg, '❌ No se pudo verificar el número del remitente. No se admiten identidades LID sin resolver.')

            return true
        }
        const admin = owners.has(who)

        const existingPending = getPending(who)

        const reply = body(msg.message).trim()

        const action = cmd?.cmd

        if (cmd)
        {
            pending.delete(who)
        }
        else if (!existingPending) return false

        const p = cmd ? null : existingPending

        if (action === 'listsubbot')
        {
            const list = readDb().sessions.filter(s => admin || s.owner === who)

            await say(sock, chat, msg, displayList(list, admin))

            return true
        }
        if (action === 'delsubbot' && cmd.args[0]?.toLowerCase() === 'all')
        {
            if (!admin) { await say(sock, chat, msg, '🔒 .delsubbot all es exclusivo del propietario.'); return true }

            const total = readDb().sessions.length

            if (!total) { await say(sock, chat, msg, 'No hay subbots que eliminar.'); return true }

            setPending(who, { step: 'confirm-all' })

            await say(sock, chat, msg, `⚠️ Vas a eliminar ${total} subbots. Escribe ELIMINAR TODOS para confirmar o CANCELAR.`)

            return true
        }
        if (action === 'delsubbot')
        {
            const own = readDb().sessions.filter(s => admin || s.owner === who)

            if (!own.length) { await say(sock, chat, msg, 'No tienes subbots disponibles para desvincular.'); return true }

            setPending(who, { step: 'choose-delete', ids: own.map(s => s.id) })

            await say(sock, chat, msg, `🗑️ *¿QUÉ SUBBOT QUIERES DESVINCULAR?*\n${DIVIDER}\n\n` + own.map((s, i) =>
                `${i + 1}. ${modeIcon(s.mode)} ${s.alias || 'Subbot'} — ${stateLabel(s.id)} · \`${s.id.slice(0, 8)}\``

            ).join('\n') + '\n\nResponde con el número de la opción o CANCELAR.')

            return true
        }
        if (action === 'subbot')
        {
            setPending(who, { step: 'choose-method' })

            await say(sock, chat, msg, `🤖 *KENNYBOT V2 · CREAR SUBBOT*\n${DIVIDER}\n\n1. 🔑 Código de vinculación\n2. 📷 Código QR\n\nResponde *1* o *2* (o CANCELAR).\n\n_Solo vincula cuentas propias o con permiso de su titular._`)

            return true
        }
        if (cmd)
        {
            return false
        }
        if (reply.toUpperCase() === 'CANCELAR')
        {
            pending.delete(who)

            await say(sock, chat, msg, '✅ Operación cancelada.')

            return true
        }
        if (p.step === 'choose-method')
        {
            if (!['1', '2'].includes(reply)) { await say(sock, chat, msg, 'Responde 1 (código), 2 (QR) o CANCELAR.'); return true }

            if (reply === '1')
            {
                setPending(who, { step: 'phone' })

                await say(sock, chat, msg, '📱 Escribe el número de WhatsApp que deseas vincular, con código de país y sin +. Debes controlar esa cuenta para ingresar el código.')
            } else
            {
                const record = { id: crypto.randomBytes(8).toString('hex'), owner: who, mode: 'qr', createdAt: Date.now(), alias: 'Subbot QR' }

                await updateDb(db => { db.sessions.push(record) })

                pending.delete(who)

                try
                {
                    await say(sock, chat, msg, '📷 Generando QR. Escanéalo desde WhatsApp → Dispositivos vinculados. No compartas la imagen.')

                    await connect(record, {
                        qr: buffer => sock.sendMessage(chat, { image: buffer, caption: '📷 QR privado para vincular tu subbot. Caduca pronto.' }),
                        error: async error => { await say(sock, chat, msg, '❌ ' + error) }
                    })
                } catch (e) { await removeSession(record.id); await say(sock, chat, msg, '❌ ' + e.message) }
            }
            return true
        }
        if (p.step === 'phone')
        {
            const phone = digits(reply)

            if (!isPhone(phone) || reply.replace(/[\d+\s\-()]/g, '') !== '')
            {
                await say(sock, chat, msg, 'Número inválido. Usa entre 8 y 15 dígitos, con prefijo internacional, o CANCELAR.')

                return true
            }
            const record = { id: crypto.randomBytes(8).toString('hex'), owner: who, mode: 'code', phone, createdAt: Date.now(), alias: 'Subbot ' + mask(phone) }

            await updateDb(db => { db.sessions.push(record) })

            pending.delete(who)

            try
            {
                await say(sock, chat, msg, '🔑 Preparando código privado de emparejamiento. No se lo facilites a nadie.')

                await connect(record, {
                    code: async code => { await say(sock, chat, msg, `🔑 *Código:* ${code}\nIngresa este código en los dispositivos vinculados de la cuenta ${mask(phone)}.`) },
                    error: async error => { await say(sock, chat, msg, '❌ ' + error) }
                })
            } catch (e) { await removeSession(record.id); await say(sock, chat, msg, '❌ ' + e.message) }

            return true
        }
        if (p.step === 'choose-delete')
        {
            const n = Number(reply)

            if (!/^\d+$/.test(reply) || !Number.isInteger(n) || n < 1 || n > p.ids.length)
            {
                await say(sock, chat, msg, 'Elige un número válido de la lista o escribe CANCELAR.')

                return true
            }
            const id = p.ids[n - 1]

            const record = readDb().sessions.find(s => s.id === id && (admin || s.owner === who))

            if (!record) { pending.delete(who); await say(sock, chat, msg, 'Esa sesión ya no existe o no te pertenece.'); return true }

            setPending(who, { step: 'confirm-delete', id })

            await say(sock, chat, msg, `⚠️ ¿Desvincular ${record.alias} (${id.slice(0, 8)})?\nResponde SI para eliminar la sesión o CANCELAR.`)

            return true
        }
        if (p.step === 'confirm-delete')
        {
            if (!['SI', 'SÍ'].includes(reply.toUpperCase())) { await say(sock, chat, msg, 'Responde SI para confirmar o CANCELAR.'); return true }

            const rec = readDb().sessions.find(s => s.id === p.id && (admin || s.owner === who))

            pending.delete(who)

            if (!rec) { await say(sock, chat, msg, 'La sesión ya no está disponible.'); return true }

            await removeSession(p.id)

            await say(sock, chat, msg, '✅ Subbot desvinculado y credenciales locales eliminadas.\n\n▫️ KennyBot V2')

            return true
        }
        if (p.step === 'confirm-all')
        {
            if (!admin) { pending.delete(who); return true }

            if (reply.toUpperCase() !== 'ELIMINAR TODOS') { await say(sock, chat, msg, 'Escribe exactamente ELIMINAR TODOS o CANCELAR.'); return true }

            pending.delete(who)

            const ids = readDb().sessions.map(s => s.id)

            for (const id of ids) await removeSession(id)

            await say(sock, chat, msg, `✅ Se desvincularon ${ids.length} subbots. Los perfiles main y brazil no fueron modificados.\n\n▫️ KennyBot V2`)

            return true
        }
        return false
    }
    async function startAuthorized()

    { // Name preserved for backwards compatibility with V1 index hook.

        await fsp.mkdir(ROOT_AUTH, { recursive: true, mode: 0o700 })

        for (const record of readDb().sessions)
        {
            if (fs.existsSync(path.join(dirFor(record.id), 'creds.json')))
            {
                await connect(record).catch(e => log('error', '[subbot] Restauración: ' + e.message))
            }
        }
    }
    async function shutdown()
    {
        closing = true

        pending.clear()

        await Promise.all([...connected.keys()].map(id => stop(id)))
    }
    return { handle, startAuthorized, shutdown, _test: { readDb, commandOf, identity, stateLabel } }
}

module.exports = { makeManager }