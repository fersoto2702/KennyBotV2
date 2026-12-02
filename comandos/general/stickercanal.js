/* ───────────────────────────────────────────────────────────────
 * KENNYBOT V2 · STICKERCANAL
 * Publicar stickers con sonido en canales de WhatsApp, por enlace,
 * con modos de diagnóstico para aislar texto / sticker / imagen.
 *
 * Índice:
 *   Constantes e íconos ................. línea 30
 *   Utilidades y mensajes ................ línea 70
 *   Canal y permisos ..................... línea 230
 *   Modos de diagnóstico ................. línea 290
 *   Comando principal (execute) .......... línea 390
 * ─────────────────────────────────────────────────────────────── */

const core = require('../../src/system/soundStickerCore')
const { downloadContentFromMessage } = require('@whiskeysockets/baileys')
const crypto = require('node:crypto')

const COOLDOWN_MS = 15000
const lastUse = new Map()

const MAX_TEST_STICKER_BYTES = 1024 * 1024
const MAX_TEST_IMAGE_BYTES = 5 * 1024 * 1024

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
    sound: '🔊',
    text: '🧪📝',
    sticker: '🧪🏷️',
    image: '🧪🖼️'
}

// ── Utilidades y mensajes ─────────────────────────────────────────

/**
 * Ícono de "en espera" según la hora local: sol de día, luna de noche.
 * Puramente decorativo, no afecta ninguna condición del flujo.
 * @returns {string}
 */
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

/** Texto de ayuda, en bloque de código monospace (los asteriscos quedan literales). */
function instructions() {
    return [
        '```',
        `${ICON.sound} KENNYBOT V2 · STICKER A CANAL`,
        '━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '',
        '*Publicar sticker con sonido*',
        'Responde a un video con sonido o a un sticker sonoro y escribe:',
        '.stickercanal https://whatsapp.com/channel/CODIGO',
        '',
        '━━━━━━━━━━━━━━━━━━━━━━━━━━',

        '*Diagnosticar el envío al canal (sin sticker)*',
        '.stickercanal https://whatsapp.com/channel/CODIGO prueba',
        'La prueba envía únicamente un texto al canal.',
        '',

        '━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '*Diagnosticar envío de sticker normal*',
        'Responde a un sticker y escribe:',
        '.stickercanal https://whatsapp.com/channel/CODIGO pruebasticker',
        'Se publicará como sticker normal, sin adjuntar audio.',
        '',

        '━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '*Diagnosticar imagen normal*',
        'Responde a una imagen y escribe:',
        '.stickercanal https://whatsapp.com/channel/CODIGO pruebaimagen',
        '',

        '━━━━━━━━━━━━━━━━━━━━━━━━━━',
        'Solo se aceptan enlaces completos HTTPS de canales.',
        'Cualquier persona puede usar este comando.',
        'La sesión conectada debe tener permisos para publicar.',
        'Los stickers con sonido en canales son experimentales.',
        '',
        
        '» Flujo: enlace + responder video/sticker + ser admin = listo',
        '```'
    ].join('\n')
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

// ── Modos de diagnóstico ──────────────────────────────────────────

/** Descarga un sticker citado para reenviarlo tal cual, sin audio. */
async function downloadStickerForTest(payload) {
    if (!payload?.mediaKey || (!payload?.directPath && !payload?.url)) {
        throw new Error('El sticker citado no tiene datos suficientes para descargarse.')
    }

    const parts = []
    let total = 0
    const stream = await downloadContentFromMessage(payload, 'sticker')

    for await (const part of stream) {
        const buffer = Buffer.from(part)
        total += buffer.length
        if (total > MAX_TEST_STICKER_BYTES) {
            throw new Error('El sticker supera el límite de 1 MB para la prueba.')
        }
        parts.push(buffer)
    }

    const file = Buffer.concat(parts)
    if (!file.length || file.toString('ascii', 0, 4) !== 'RIFF' ||
        file.toString('ascii', 8, 12) !== 'WEBP') {
        throw new Error('El contenido descargado no es un sticker WebP válido.')
    }
    return file
}

/** Descarga una imagen citada para publicarla tal cual, como prueba. */
async function downloadImageForTest(payload) {
    if (!payload?.mediaKey || (!payload?.directPath && !payload?.url)) {
        throw new Error('La imagen citada no tiene datos suficientes para descargarse.')
    }
    const parts = []
    let total = 0
    const stream = await downloadContentFromMessage(payload, 'image')
    for await (const part of stream) {
        const buffer = Buffer.from(part)
        total += buffer.length
        if (total > MAX_TEST_IMAGE_BYTES) {
            throw new Error('La imagen supera el límite de 5 MB para la prueba.')
        }
        parts.push(buffer)
    }
    const file = Buffer.concat(parts)
    if (!file.length) throw new Error('No se pudo descargar la imagen citada.')
    return file
}

/**
 * "Runner" compartido por las tres pruebas de diagnóstico (texto, sticker
 * normal e imagen): mismo esqueleto de estado → cooldown → intento →
 * registro → mensaje final, para no repetirlo tres veces en execute().
 */
async function runDiagnostic(sock, chat, status, id, execId, {
    icon,
    startText,
    task,
    logTag,
    logExtra = {},
    successText,
    errorIntro
}) {
    await updateStatus(sock, chat, status?.key, progressLine(3, `${icon} ${startText}`, waitIcon()))
    lastUse.set(id, Date.now())

    try {
        const result = await task()

        logLine(execId, logTag, 'ok')
        console.log(`[stickercanal] ${logTag}:`, {
            ...logExtra,
            messageId: result?.key?.id || 'NO_DISPONIBLE'
        })

        return updateStatus(
            sock, chat, status?.key,
            `${progressLine(4, successText(result), ICON.ok)}\n${footer(execId)}`
        )
    } catch (error) {
        lastUse.delete(id)
        logLine(execId, `ERROR · ${logTag}`, 'error')
        console.error(`[stickercanal] Error ${logTag}:`, error)
        return updateStatus(
            sock, chat, status?.key,
            `${ICON.error} ${errorIntro}\n${mapError(error)}\n${footer(execId)}`
        )
    }
}

// ── Comando principal ─────────────────────────────────────────────

async function execute({ sock, msg, from, args = [] }) {
    const chat = from || msg?.key?.remoteJid
    const execId = crypto.randomBytes(2).toString('hex').toUpperCase()

    console.log(consoleBox(execId))

    const code = channelCode(args[0])
    const diagnostic = args.length === 2 && String(args[1]).toLowerCase() === 'prueba'
    const stickerTest = args.length === 2 && String(args[1]).toLowerCase() === 'pruebasticker'
    const imageTest = args.length === 2 && String(args[1]).toLowerCase() === 'pruebaimagen'

    if (!code || (args.length !== 1 && !diagnostic && !stickerTest && !imageTest)) {
        return reply(sock, chat, msg, instructions())
    }

    // El modo de diagnóstico no exige responder a un video ni a un sticker.
    const chosen = diagnostic ? null : resolveMedia(msg)
    if (!diagnostic && !chosen) {
        return reply(sock, chat, msg, `${ICON.error} Responde a un video con sonido o a un sticker sonoro y escribe el comando con el enlace del canal.`)
    }

    if (imageTest && chosen?.type !== 'image') {
        return reply(sock, chat, msg, `${ICON.error} Para pruebaimagen responde a una imagen JPG o PNG.`)
    }

    if (stickerTest && chosen?.type !== 'sticker') {
        return reply(sock, chat, msg, `${ICON.error} Para pruebasticker responde a un sticker (normal o sonoro), no a un video.`)
    }

    if (!diagnostic && !stickerTest && !imageTest &&
        !['video', 'sticker'].includes(chosen?.type)) {
        return reply(sock, chat, msg,
            `${ICON.error} Para publicar con sonido debes responder a un video con audio o a un sticker sonoro.`)
    }

    const id = `${sock.botProfileId || 'main'}|${senderId(msg)}|${chat}`
    const waitMs = remainingCooldown(id)
    if (waitMs) {
        return reply(sock, chat, msg, `⏳ Espera ${Math.ceil(waitMs / 1000)} segundos antes de volver a publicar.`)
    }

    if (typeof sock.newsletterMetadata !== 'function') {
        return reply(sock, chat, msg, `${ICON.error} Esta versión de Baileys no dispone de newsletterMetadata().`)
    }

    logLine(execId, `Iniciado por ${senderId(msg)}`)

    const sourceGroup = await groupDisplayName(sock, chat)
    const sourceLabel = sourceGroup || chat
    const status = await reply(sock, chat, msg, progressLine(1, 'Consultando el canal y sus permisos…', waitIcon()))
    let channel

    try {
        channel = await resolveChannel(sock, code)
    } catch (error) {
        logLine(execId, 'ERROR · Consulta de canal', 'error')
        console.error('[stickercanal] Consulta:', error)
        return updateStatus(sock, chat, status?.key, `${ICON.error} ${mapError(error)}\n${footer(execId)}`)
    }

    if (channel.role && !['ADMIN', 'OWNER'].includes(channel.role)) {
        return updateStatus(
            sock, chat, status?.key,
            `${roleBadge(channel.role)} La cuenta conectada figura como *${channel.role}* en este canal y no puede publicar.\n${footer(execId)}`
        )
    }

    if (!channel.role) {
        console.warn(`[stickercanal] Rol no disponible para ${channel.jid}. WhatsApp validará el permiso al publicar.`)
    }

    await updateStatus(
        sock, chat, status?.key,
        progressLine(2, 'Permisos confirmados', roleBadge(channel.role))
    )

    if (diagnostic) {
        return runDiagnostic(sock, chat, status, id, execId, {
            icon: ICON.text,
            startText: 'Enviando un texto de diagnóstico al canal…',
            task: () => sock.sendMessage(channel.jid, {
                text: `${ICON.text} Prueba de publicación KennyBot V2`
            }),
            logTag: 'Prueba de texto solicitada',
            logExtra: {
                grupoOrigen: sourceLabel,
                canal: channel.jid,
                nombre: channel.name,
                rol: channel.role || 'NO_DISPONIBLE'
            },
            successText: () =>
                `Texto de prueba enviado para *${channel.name}*.\n` +
                `${ICON.info} Comprueba manualmente si aparece en el canal. Que Baileys no devuelva un error no confirma la publicación.`,
            errorIntro: 'Falló la prueba de publicación.'
        })
    }

    if (imageTest) {
        return runDiagnostic(sock, chat, status, id, execId, {
            icon: ICON.image,
            startText: 'Descargando la imagen y probando su publicación…',
            // sendMessage, en esta versión de Baileys (conocida internamente
            // como "rc13"), pasa el JID del destino directamente a
            // generateWAMessageContent/prepareWAMessageMedia, así que no hace
            // falta construir el mensaje a mano aquí.
            task: async () => {
                const buffer = await downloadImageForTest(chosen.data)
                return sock.sendMessage(channel.jid, {
                    image: buffer,
                    mimetype: chosen.data.mimetype || 'image/jpeg',
                    caption: `${ICON.image} Prueba multimedia KennyBot V2`
                })
            },
            logTag: 'Prueba de imagen solicitada',
            logExtra: {
                grupoOrigen: sourceLabel,
                canal: channel.jid
            },
            successText: () =>
                'Envío de imagen solicitado. Comprueba si aparece en el canal. ' +
                'Un ID de mensaje no confirma que WhatsApp la haya publicado.',
            errorIntro: 'Falló la prueba de imagen.'
        })
    }

    if (stickerTest) {
        return runDiagnostic(sock, chat, status, id, execId, {
            icon: ICON.sticker,
            startText: 'Descargando el sticker y probando el envío sin audio…',
            // Se genera un nuevo mensaje multimedia normal; no se usa
            // relayExistingSoundSticker ni el audio adjunto al sticker citado.
            task: async () => {
                const stickerBuffer = await downloadStickerForTest(chosen.data)
                return sock.sendMessage(channel.jid, { sticker: stickerBuffer })
            },
            logTag: 'Prueba de sticker normal solicitada',
            logExtra: {
                grupoOrigen: sourceLabel,
                canal: channel.jid,
                nombre: channel.name,
                rol: channel.role || 'NO_DISPONIBLE'
            },
            successText: () =>
                `Envío de sticker normal solicitado para *${channel.name}*.`,
            errorIntro: 'Falló la prueba del sticker normal.'
        })
    }

    await updateStatus(sock, chat, status?.key, progressLine(3, 'Generando y publicando el sticker…', waitIcon()))
    lastUse.set(id, Date.now())

    try {
        let stats = null

        if (chosen.type === 'video') {
            if (typeof core.makeAndSend !== 'function') {
                throw new Error('soundStickerCore no exporta makeAndSend().')
            }
            stats = await core.makeAndSend(sock, channel.jid, chosen, null, msg, {
                soundMode: 'original', fit: 'cuadrado'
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

        logLine(execId, `Publicado en ${channel.name} (${channel.jid})`, 'ok')
        console.log(`[stickercanal] Solicitado desde ${sourceLabel} | destino ${channel.name} (${channel.jid}) | remitente ${senderId(msg)}`)

        const resumen = [
            '',
            '📋 Resumen',
            `• Canal: ${channel.name}`,
            `• Rol: ${roleBadge(channel.role)} ${channel.role || 'NO_DISPONIBLE'}`,
            `• ID: \`${execId}\``
        ].join('\n')

        return updateStatus(
            sock, chat, status?.key,
            `${progressLine(4, `Envío solicitado al canal *${channel.name}*`, ICON.ok)}` +
            `${statChip(stats)}` +
            `${resumen}\n` +
            `${footer(execId)}`
        )
    } catch (error) {
        lastUse.delete(id)
        logLine(execId, 'ERROR · Publicación', 'error')
        console.error('[stickercanal] Error de envío:', error)
        return updateStatus(sock, chat, status?.key, `${ICON.error} No se pudo publicar el sticker.\n${mapError(error)}\n${footer(execId)}`)
    }
}

module.exports = {
    name: 'stickercanal',
    aliases: ['stcanal'],
    category: 'general',
    description: 'Comando público para publicar stickers sonoros en canales por enlace',
    execute
}