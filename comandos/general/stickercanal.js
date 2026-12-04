/* ───────────────────────────────────────────────────────────────
 * KENNYBOT V2 · STICKERCANAL
 * Publicación de stickers sonoros en canales por enlace.
 *
 * Reglas de acceso:
 * - La orden debe ser enviada por la propia cuenta conectada (fromMe).
 * - Esa misma cuenta debe figurar como ADMIN u OWNER del canal.
 * - Ante permisos desconocidos se deniega el envío.
 *
 * Esta versión no incluye prueba / pruebasticker / pruebaimagen.
 * La API de Baileys no verifica de forma fiable el rol en un canal de
 * una persona externa que escribe en un grupo; no se le otorga acceso.
 * ─────────────────────────────────────────────────────────────── */

const core = require('../../src/system/soundStickerCore')
const crypto = require('node:crypto')

const COOLDOWN_MS = 15000
const lastUse = new Map()
const CHANNEL_CODE_MIN_LENGTH = 15
const CHANNEL_CODE_MAX_LENGTH = 40
const CHANNEL_LINK = new RegExp(
    `^https:\\/\\/(?:www\\.)?whatsapp\\.com\\/channel\\/([A-Za-z0-9_-]{${CHANNEL_CODE_MIN_LENGTH},${CHANNEL_CODE_MAX_LENGTH}})\\/?(?:\\?[^\\s]*)?$`,
    'i'
)

const PROGRESS_STEPS = 4
const ICON = {
    ok: '✅',
    error: '❌',
    lock: '🔒',
    info: 'ℹ️',
    sound: '🔊'
}

function waitIcon() {
    const hour = new Date().getHours()
    return hour >= 6 && hour < 19 ? '🌞' : '🌙'
}

/**
 * Semáforo visual de confianza sobre el rol detectado en el canal.
 * @param {string|null} role
 * @returns {string} 🟢 admin/owner · 🟡 desconocido · 🔴 denegado
 */
function roleBadge(role) {
    if (['ADMIN', 'OWNER'].includes(role)) return '🟢'
    if (!role) return '🟡'
    return '🔴'
}

/**
 * Barra de progreso de texto (▰ llenos / ▱ vacíos) sobre PROGRESS_STEPS pasos.
 * @param {number} step
 * @returns {string}
 */
function progressBar(step) {
    const filled = Math.max(0, Math.min(PROGRESS_STEPS, step))
    return '▰'.repeat(filled) + '▱'.repeat(PROGRESS_STEPS - filled)
}

/**
 * Línea de estado con barra + etiqueta + insignia opcional.
 * @param {number} step
 * @param {string} label
 * @param {string} [badge]
 * @returns {string}
 */
function progressLine(step, label, badge = '') {
    const [firstLine, ...rest] = String(label).split('\n')
    const head = `${progressBar(step)} ${firstLine}${badge ? ` ${badge}` : ''}`
    return rest.length ? [head, ...rest].join('\n') : head
}

/**
 * Firma de marca al pie de los mensajes clave, con el ID de la corrida
 * para cruzarlo con el log de consola si algo falla.
 * @param {string} execId
 * @returns {string}
 */
function footer(execId) {
    return `▫️ KennyBot V2 · StickerCanal · \`#${execId}\``
}

/**
 * Ficha con duración/peso del sticker generado, si el núcleo los reportó.
 * @param {{seconds?: number|null, bytes?: number|null}|null} stats
 * @returns {string} Línea lista para anexar, o cadena vacía si no hay datos.
 */
function statChip(stats) {
    if (!stats) return ''

    const parts = []

    if (Number.isFinite(stats.seconds)) {
        parts.push(`${stats.seconds.toFixed(1)}s`)
    }

    if (Number.isFinite(stats.bytes)) {
        parts.push(`${(stats.bytes / 1024).toFixed(0)} KB`)
    }

    return parts.length ? `\n🎞️ ${parts.join(' · ')}` : ''
}

/**
 * Hora local en formato HH:MM:SS, para el log de consola con estilo CMD.
 * @returns {string}
 */
function timestamp() {
    return new Date().toLocaleTimeString('es-MX', { hour12: false })
}

// Colores ANSI para la consola. Se desactivan solos si la salida no es
// una terminal (por ejemplo, al redirigir los logs a un archivo) o si
// NO_COLOR está definida, para no ensuciar logs no interactivos.
const ANSI = {
    reset: '\x1b[0m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    cyan: '\x1b[36m',
    magenta: '\x1b[35m'
}

const COLOR_ENABLED =
    Boolean(process.stdout?.isTTY) && !process.env.NO_COLOR

/**
 * Envuelve un texto en un color ANSI, si los colores están habilitados.
 * @param {string} code Uno de los valores de ANSI.
 * @param {string} text
 * @returns {string}
 */
function colorize(code, text) {
    return COLOR_ENABLED ? `${code}${text}${ANSI.reset}` : text
}

/**
 * Línea de log con el mismo formato que usa el resto de KennyBot V2
 * ([HH:MM:SS] ⚡ CMD KennyBot | comando#ID → detalle), coloreada según
 * el tipo de evento.
 * @param {string} execId
 * @param {string} text
 * @param {'info'|'ok'|'error'} [kind]
 */
function logLine(execId, text, kind = 'info') {
    const color =
        kind === 'ok' ? ANSI.green :
        kind === 'error' ? ANSI.red :
        ANSI.cyan

    console.log(
        colorize(color, `[${timestamp()}] ⚡ CMD KennyBot | stickercanal#${execId} → ${text}`)
    )
}

/**
 * Caja ASCII que marca visualmente el inicio de cada ejecución del
 * comando en la consola, para separarlas unas de otras en el scroll.
 * @param {string} execId
 * @returns {string}
 */
function consoleBox(execId) {
    const label = ` stickercanal#${execId} · ${timestamp()} `
    const width = Math.max(44, label.length + 2)
    const top = '┌' + '─'.repeat(width) + '┐'
    const mid = '│' + label.padEnd(width) + '│'
    const bottom = '└' + '─'.repeat(width) + '┘'

    return colorize(ANSI.magenta, [top, mid, bottom].join('\n'))
}

/** Deshace ephemeral/viewOnce/documentWithCaption hasta llegar al contenido real. */
function unwrap(message) {
    let current = message || {}

    for (let i = 0; i < 8; i++) {
        const next =
            current.ephemeralMessage?.message ||
            current.viewOnceMessage?.message ||
            current.viewOnceMessageV2?.message ||
            current.viewOnceMessageV2Extension?.message ||
            current.documentWithCaptionMessage?.message

        if (!next) break
        current = next
    }

    return current
}

/** Extrae video, sticker o imagen de un contenido de mensaje ya desenvuelto. */
function mediaFrom(message) {
    const content = unwrap(message)
    if (content.videoMessage) return { type: 'video', data: content.videoMessage }
    if (content.stickerMessage) return { type: 'sticker', data: content.stickerMessage }
    if (content.imageMessage) return { type: 'image', data: content.imageMessage }
    return null
}

/** Busca el media citado primero, y si no hay, el del propio mensaje. */
function resolveMedia(msg) {
    const content = unwrap(msg?.message)

    for (const type of [
        'extendedTextMessage',
        'imageMessage',
        'videoMessage',
        'stickerMessage',
        'documentMessage'
    ]) {
        const quoted = content[type]?.contextInfo?.quotedMessage
        const media = quoted ? mediaFrom(quoted) : null
        if (media) return media
    }

    return mediaFrom(msg?.message)
}

/** Valida y extrae el código de un enlace completo de canal (nada de código suelto). */
function channelCode(value) {
    const match = CHANNEL_LINK.exec(String(value || '').trim())
    return match ? match[1] : null
}

/** Lee el rol del visor en los distintos formatos que puede traer la metadata. */
function viewerRole(metadata) {
    const raw =
        metadata?.viewer_metadata?.role ||
        metadata?.viewerMetadata?.role ||
        metadata?.result?.viewer_metadata?.role ||
        metadata?.result?.viewerMetadata?.role ||
        ''

    return String(raw).trim().toUpperCase()
}

/** Nombre del grupo de origen, si el comando se usó dentro de uno. */
async function groupDisplayName(sock, chat) {
    if (!String(chat || '').endsWith('@g.us')) return null
    try {
        const metadata = await sock.groupMetadata(chat)
        return String(metadata?.subject || metadata?.name || '').trim() || null
    } catch (error) {
        console.warn('[stickercanal] No se pudo consultar el nombre del grupo:', error.message)
        return null
    }
}

/** Nombre legible del canal, probando los distintos formatos de metadata. */
function channelName(metadata, fallback = 'Canal de WhatsApp') {
    const candidates = [
        metadata?.thread_metadata?.name?.text,
        metadata?.threadMetadata?.name?.text,
        metadata?.result?.thread_metadata?.name?.text,
        metadata?.result?.threadMetadata?.name?.text,
        metadata?.name?.text,
        metadata?.result?.name?.text,
        metadata?.name,
        metadata?.result?.name
    ]

    for (const value of candidates) {
        if (typeof value !== 'string') continue

        const name = value.trim()

        if (
            name &&
            !name.endsWith('@newsletter')
        ) {
            return name
        }
    }

    return fallback
}

/** Identificador del remitente, para el cooldown y los logs. */
function senderId(msg) {
    return String(
        msg?.key?.participant ||
        msg?.key?.participantAlt ||
        msg?.key?.remoteJid ||
        ''
    )
}

/** Milisegundos restantes de cooldown para un identificador dado. */
function remainingCooldown(id) {
    const last = lastUse.get(id) || 0
    return Math.max(0, COOLDOWN_MS - (Date.now() - last))
}

/** Traduce errores comunes de WhatsApp/Baileys a un mensaje legible. */
function mapError(error) {
    const reason = String(error?.data || error?.message || error || '')
    const lower = reason.toLowerCase()

    if (lower.includes('429') || lower.includes('rate')) {
        return 'WhatsApp limitó temporalmente los envíos. Inténtalo más tarde.'
    }
    if (lower.includes('403') || lower.includes('forbidden') || lower.includes('not-authorized')) {
        return 'WhatsApp rechazó la publicación. Comprueba los permisos de administrador de la sesión conectada.'
    }
    if (lower.includes('404') || lower.includes('item-not-found')) {
        return 'No se encontró el canal o su enlace dejó de ser válido.'
    }

    return reason.slice(0, 300)
}

/** Responde citando el mensaje original. */
async function reply(sock, chat, msg, text) {
    return sock.sendMessage(chat, { text }, { quoted: msg })
}

/** Edita el mensaje de estado; si el Baileys instalado no soporta editar, manda uno nuevo. */
async function updateStatus(sock, chat, key, text) {
    if (!key) return
    try {
        await sock.sendMessage(chat, { text, edit: key })
    } catch (error) {
        console.error('[stickercanal] No se pudo editar el estado:', error.message)
        await sock.sendMessage(chat, { text }).catch(() => {})
    }
}

// ── Canal y permisos ──────────────────────────────────────────────

/** Resuelve JID, nombre y rol de un canal a partir de su código de invitación. */
async function resolveChannel(sock, code) {
    const metadata = await sock.newsletterMetadata('invite', code)

    const jid = String(
        metadata?.id ||
        metadata?.result?.id ||
        ''
    )

    if (!jid.endsWith('@newsletter')) {
        throw new Error(
            'WhatsApp no devolvió un identificador válido del canal.'
        )
    }

    let role = viewerRole(metadata)
    let name = channelName(metadata, '')

    // Consultar el canal por JID si falta el nombre o el rol: la consulta
    // por invitación a veces no trae viewer_metadata, incluso para el
    // propio admin/owner.
    if (!name || !role) {
        try {
            const byJid = await sock.newsletterMetadata('jid', jid)

            role = role || viewerRole(byJid)

            const resolvedName = channelName(byJid, '')

            if (resolvedName) {
                name = resolvedName
            }
        } catch (error) {
            console.warn(
                '[stickercanal] Consulta por JID:',
                error.message
            )
        }
    }

    if (!name) {
        console.warn(
            `[stickercanal] WhatsApp no devolvió el nombre del canal ${jid}`
        )

        name = 'Canal de WhatsApp'
    }

    return {
        jid,
        role,
        name
    }
}

// ── Comando principal ─────────────────────────────────────────────

function isOwnAccountCommand(msg) {
    // fromMe is provided by Baileys, rather than matching guessed phone
    // numbers or LIDs from another participant.
    return msg?.key?.fromMe === true
}

function isAllowedChannelRole(role) {
    return role === 'ADMIN' || role === 'OWNER'
}

function instructions() {
    return [
        '🔊 *KENNYBOT V2 · STICKER A CANAL*',
        '',
        'Responde a un video con sonido o un sticker sonoro:',
        '.stickercanal https://whatsapp.com/channel/CODIGO',
        '',
        'Alias: .stcanal',
        'Solo se admite la cuenta conectada que sea ADMIN u OWNER del canal.',
        'No están disponibles los antiguos modos de prueba.'
    ].join('\n')
}

async function execute({ sock, msg, from, args = [] }) {
    const chat = from || msg?.key?.remoteJid
    const execId = crypto.randomBytes(2).toString('hex').toUpperCase()

    console.log(consoleBox(execId))

    // Never process any audio/video or contact the channel for a third party.
    // External admins cannot be authenticated as channel admins through
    // newsletterMetadata(viewer_metadata), which describes the socket user.
    if (!isOwnAccountCommand(msg)) {
        console.warn('[stickercanal][AUTH] Rechazado: remitente externo', {
            perfil: sock?.botProfileId || 'main',
            grupo: String(chat || '').endsWith('@g.us')
        })
        return reply(
            sock, chat, msg,
            '🔒 Solo la propia cuenta del bot o subbot, siendo ADMIN u OWNER del canal, puede publicar. ' +
            'No es posible verificar aquí el rol de otros integrantes del grupo.'
        )
    }

    const code = args.length === 1 ? channelCode(args[0]) : null
    if (!code) {
        return reply(sock, chat, msg, instructions())
    }

    const chosen = resolveMedia(msg)
    if (!chosen || !['video', 'sticker'].includes(chosen.type)) {
        return reply(
            sock, chat, msg,
            '❌ Responde a un video con sonido o a un sticker sonoro y escribe .stickercanal con el enlace.'
        )
    }

    const id = `${sock.botProfileId || 'main'}|${senderId(msg)}|${chat}`
    const waitMs = remainingCooldown(id)
    if (waitMs) {
        return reply(sock, chat, msg, `⏳ Espera ${Math.ceil(waitMs / 1000)} segundos antes de volver a publicar.`)
    }

    if (typeof sock.newsletterMetadata !== 'function') {
        return reply(sock, chat, msg, '❌ Esta versión de Baileys no permite consultar los permisos del canal.')
    }

    logLine(execId, 'Inicio de publicación solicitada')
    const sourceGroup = await groupDisplayName(sock, chat)
    const sourceLabel = sourceGroup || chat
    const status = await reply(sock, chat, msg, progressLine(1, 'Consultando el canal y sus permisos…', waitIcon()))

    let channel
    try {
        channel = await resolveChannel(sock, code)
    } catch (error) {
        console.error('[stickercanal] Consulta:', error)
        return updateStatus(sock, chat, status?.key, `❌ ${mapError(error)}\n${footer(execId)}`)
    }

    // Fail closed: unknown role is never equivalent to authorization.
    if (!isAllowedChannelRole(channel.role)) {
        console.warn('[stickercanal][AUTH] Rechazado: rol del canal', {
            perfil: sock.botProfileId || 'main',
            canal: channel.jid,
            rol: channel.role || 'DESCONOCIDO'
        })
        return updateStatus(
            sock, chat, status?.key,
            `🔒 No se puede publicar en *${channel.name}*.\n` +
            `Solo ADMIN u OWNER. Rol de la cuenta conectada: *${channel.role || 'NO VERIFICABLE'}*.\n` +
            footer(execId)
        )
    }

    await updateStatus(sock, chat, status?.key, progressLine(2, 'Permisos ADMIN/OWNER verificados', '🟢'))
    await updateStatus(sock, chat, status?.key, progressLine(3, 'Generando y publicando el sticker…', waitIcon()))
    lastUse.set(id, Date.now())

    try {
        let stats
        if (chosen.type === 'video') {
            if (typeof core.makeAndSend !== 'function') {
                throw new Error('soundStickerCore no exporta makeAndSend().')
            }
            stats = await core.makeAndSend(sock, channel.jid, chosen, null, msg, {
                soundMode: 'original',
                fit: 'cuadrado'
            })
        } else {
            if (typeof core.relayExistingSoundSticker !== 'function') {
                throw new Error('soundStickerCore no exporta relayExistingSoundSticker().')
            }
            if (typeof core.inspectStickerAudio === 'function') {
                const audioState = await core.inspectStickerAudio(chosen.data)
                console.log('[stickercanal][AUDIO-DIAG] Referencias del sticker citado:', {
                    perfil: sock.botProfileId || 'main',
                    ...audioState
                })
            }
            stats = await core.relayExistingSoundSticker(sock, channel.jid, chosen.data)
        }

        logLine(execId, `Envío solicitado a ${channel.name}`, 'ok')
        console.log(`[stickercanal] Origen ${sourceLabel} | destino ${channel.name} (${channel.jid})`)
        const summary = [
            '',
            '📋 Resumen',
            `• Canal: ${channel.name}`,
            `• Rol: 🟢 ${channel.role}`,
            `• ID: \`${execId}\``
        ].join('\n')
        return updateStatus(
            sock, chat, status?.key,
            `${progressLine(4, `Envío solicitado al canal *${channel.name}*`, ICON.ok)}` +
            `${statChip(stats)}${summary}\n${footer(execId)}`
        )
    } catch (error) {
        lastUse.delete(id)
        logLine(execId, 'ERROR · Publicación', 'error')
        console.error('[stickercanal] Error de envío:', error)
        return updateStatus(
            sock, chat, status?.key,
            `${ICON.error} No se pudo publicar el sticker.\n${mapError(error)}\n${footer(execId)}`
        )
    }
}

module.exports = {
    name: 'stickercanal',
    aliases: ['stcanal'],
    category: 'general',
    description: 'Publicar stickers sonoros solo desde cuenta administradora del canal',
    execute
}