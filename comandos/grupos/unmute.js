const mute = require('./mute')

module.exports = {
    name: 'unmute',
    aliases: ['desmutear'],
    description: 'Quita el silencio a un usuario del grupo',
    category: 'grupos',
    adminOnly: true,
    groupOnly: true,

    async execute(ctx) {
        const args = Array.isArray(ctx.args)
            ? [...ctx.args]
            : []

        if (args.at(-1)?.toLowerCase() !== 'off') {
            args.push('off')
        }

        return mute.execute({
            ...ctx,
            args
        })
    }
}