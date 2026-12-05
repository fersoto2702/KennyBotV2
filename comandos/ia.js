const axios = require('axios')

// Este archivo conserva la ruta relativa que utiliza tu comando actual.
// Si se coloca en otra carpeta, adapta estas dos importaciones.
const logger = require('../src/utils/logger')
const ui = require('../src/utils/ui')

const MAX_QUESTION = 500
const MAX_RESPONSE = 3500
const API_URL = process.env.KENNY_AI_API_URL || 'https://api.siputzx.my.id/api/ai/glm47flash'

const http = axios.create({ timeout: 30000 })

function normalizeText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim()
}

function extractAnswer(data) {
    if (typeof data === 'string') return data.trim() || null
    if (!data || typeof data !== 'object') return null

    // Diferentes proveedores pueden envolver la respuesta en estructuras distintas.
    const queue = [data]
    const seen = new Set()
    const keys = ['result', 'response', 'answer', 'text', 'content', 'message', 'data', 'output']

    while (queue.length > 0) {
        const item = queue.shift()
        if (typeof item === 'string' && item.trim()) return item.trim()
        if (!item || typeof item !== 'object' || seen.has(item)) continue
        seen.add(item)

        if (Array.isArray(item)) {
            queue.push(...item)
            continue
        }

        for (const key of keys) {
            if (item[key] != null) queue.push(item[key])
        }
    }

    return null
}

function apiErrorMessage(error) {
    const code = error.response?.status
    if (code === 400) return 'La API rechazó la pregunta enviada.'
    if (code === 401 || code === 403) return 'La API rechazó el acceso a este servicio.'
    if (code === 404) return 'El endpoint de IA no está disponible. Revisa KENNY_AI_API_URL.'
    if (code === 429) return 'La API recibió demasiadas solicitudes. Intenta más tarde.'
    if (code >= 500) return 'El servidor de IA tiene problemas temporales.'
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
        return 'La IA tardó demasiado en responder.'
    }
    return 'La IA no respondió. Intenta nuevamente en unos momentos.'
}

async function send(sock, from, text) {
    const sendMessage = typeof sock.safeSendMessage === 'function'
        ? sock.safeSendMessage.bind(sock)
        : sock.sendMessage.bind(sock)
    return sendMessage(from, { text })
}

module.exports = {
    name: 'ia',
    aliases: ['ai', 'gpt', 'chatgpt'],
    description: 'Pregúntale algo a la IA',
    category: 'general',

    async execute({ sock, from, args = [] }) {
        const question = normalizeText(args.join(' '))

        if (!question) {
            return send(sock, from, ui.warn(
                'PREGUNTA REQUERIDA',
                'Debes escribir una pregunta.\n\nUso: .ia ¿Cuál es la capital de Japón?'
            ))
        }

        if (question.length > MAX_QUESTION) {
            return send(sock, from, ui.error(
                'PREGUNTA MUY LARGA',
                `Máximo ${MAX_QUESTION} caracteres.`
            ))
        }

        try {
            // Evita que un fallo al enviar el mensaje de progreso impida consultar la IA.
            await send(sock, from, ui.info('IA', [['Estado', 'Pensando...']]))
                .catch(() => null)

            const response = await http.get(API_URL, {
                params: { prompt: question },
                headers: { Accept: 'application/json' }
            })

            const body = response.data
            if (body?.success === false || body?.status === 'error') {
                throw new Error('La API reportó un error en la respuesta')
            }

            let answer = extractAnswer(body)
            if (!answer) throw new Error('La API respondió sin contenido de texto reconocible')

            if (answer.length > MAX_RESPONSE) {
                answer = `${answer.slice(0, MAX_RESPONSE)}\n\n...`
            }

            logger.event(`IA usada | pregunta=${question.length} chars | respuesta=${answer.length} chars`)
            return await send(sock, from, ui.success(
                'RESPUESTA IA',
                [['Respuesta', answer]]
            ))
        } catch (error) {
            logger.error(`Error ia: ${error.stack || error.message}`)
            return send(sock, from, ui.error('ERROR IA', apiErrorMessage(error)))
                .catch(() => null)
        }
    }
}