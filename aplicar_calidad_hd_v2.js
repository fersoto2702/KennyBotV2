'use strict'
// KennyBot V2: expansión de candidatos de compresión; preserva audio y canales.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')

const filename = path.join(process.cwd(), 'src', 'system', 'soundStickerCore.js')
const marker = 'KENNY_HD_ADAPTIVE_V1'
const v2marker = 'KENNY_HD_ADAPTIVE_V2'

try {
  if (!fs.existsSync(filename)) throw new Error('No existe ' + filename)
  const src = fs.readFileSync(filename, 'utf8')
  if (src.includes(v2marker)) {
    console.log('✅ La ampliación de calidad V2 ya está instalada. Reinicia KennyBot si sigue ejecutándose.')
    process.exit(0)
  }
  if (!src.includes(marker)) throw new Error('No encontré el parche HD anterior. No se modificó ningún archivo.')

  const beginning = src.indexOf('async function makeWebp(')
  const ending = src.indexOf('async function makeOgg(', beginning)
  if (beginning < 0 || ending < 0) throw new Error('No se encontró el bloque de conversión esperado.')
  const original = src.slice(beginning, ending)
  const startCandidates = original.indexOf('    const candidates = [')
  const endCandidates = original.indexOf('\n    ]', startCandidates)
  if (startCandidates < 0 || endCandidates < 0) throw new Error('No se encontró la lista de candidatos de V1.')

  const newCandidates = `    // KENNY_HD_ADAPTIVE_V2: más pruebas, sin llegar a 4/6 FPS.
    // Las primeras priorizan detalle y fluidez; las últimas pueden perder nitidez.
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
        { fps: 12, side: 320, q: 36 },
        { fps: 16, side: 320, q: 28 },
        { fps: 16, side: 288, q: 28 },
        { fps: 12, side: 320, q: 26 },
        { fps: 12, side: 288, q: 30 },
        { fps: 12, side: 256, q: 34 },
        { fps: 12, side: 256, q: 25 },
        { fps: 12, side: 224, q: 28 },
        { fps: 12, side: 192, q: 25 },
        { fps: 12, side: 160, q: 20 }
    ]`
  let revised = original.slice(0, startCandidates) + newCandidates + original.slice(endCandidates + '\n    ]'.length)
  revised = revised.replace(
    "' KiB manteniendo al menos 12 FPS y buena calidad. ' +",
    "' KiB conservando el fragmento completo y al menos 12 FPS. ' +"
  ).replace(
    "' KiB. No se generó un sticker trabado de 4 FPS.'",
    "' KiB. El archivo no se envió para evitar una animación trabada o una calidad aún menor.'"
  )
  const updated = src.slice(0, beginning) + revised + src.slice(ending)
  const check = cp.spawnSync(process.execPath, ['--check', '-'], {input:updated,encoding:'utf8'})
  if (check.status !== 0) throw new Error('Fallo de sintaxis: ' + check.stderr)
  const backup = filename + '.antes-HD-V2-' + new Date().toISOString().replace(/[:.]/g, '-') + '.bak'
  fs.copyFileSync(filename, backup)
  fs.writeFileSync(filename, updated)
  console.log('✅ Compresión adaptativa V2 instalada y sintaxis validada.')
  console.log('📁 Respaldo:', backup)
  console.log('🛡️ No se modificó el audio, la lectura de terceros ni el envío a canales.')
  console.log('Reinicia KennyBot y revisa los logs [StickerHD].')
} catch (err) {
  console.error('❌', err.message)
  process.exitCode = 1
}
