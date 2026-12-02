# KennyBot V2 — Subbots V2 (selección y eliminación)

## Instalar o actualizar

1. Detén KennyBot y respalda el repositorio; no compartas las carpetas de sesión ni el `.env`.
2. Extrae el ZIP completo en Descargas.
3. Abre PowerShell **dentro de la raíz del proyecto KennyBot**, donde vive `index.js`.
4. Instala la dependencia para generar QR: `npm install qrcode`
5. Ejecuta `node "RUTA_COMPLETA_A_LA_CARPETA_EXTRAIDA\kenny_subbots_v2\instalar_subbots_v2.js"`.
6. Reinicia con `node index.js`.

El instalador actualiza la versión previa del módulo de subbots **si el index.js tiene el hook instalado por la versión anterior**; si todavía no existe, lo integra sobre la estructura conocida. Respalda ambos archivos y verifica la sintaxis. Si las anclas del proyecto cambiaron, detiene la instalación para no dañar el código. Los archivos anteriores `database/private-subbots.json` y `sessions/private-subbots/` se conservan pero **no se migran automáticamente** a V2, para no activar cuentas de terceros sin verificar sus propietarios.

## Comandos (mensajes privados al bot principal)

- `.subbot`: menú para elegir **1 código de vinculación** (pide el número propio con prefijo internacional), o **2 QR** (envía imagen QR privada).
- `.delsubbot`: lista numerada de sesiones propias, seleccionar número y confirmar `SI`.
- `.delsubbot all`: **solo propietario**, exige escribir `ELIMINAR TODOS`; elimina todas las sesiones V2, nunca `main` o `brazil`.
- `.listsubbot`: lista sesiones propias y sus estados; el propietario puede ver el conjunto.

En cualquier menú, `CANCELAR` sale de la operación. No existe un tope de cantidad configurado, pero las sesiones consumen recursos y WhatsApp puede imponer restricciones.

**Privacidad:** usuarios distintos no pueden eliminar las sesiones de los demás ni ver su lista. Solo el propietario puede consultar y eliminar globalmente. El emparejamiento exige que el dueño de la cuenta acepte la vinculación en su WhatsApp; no envíes códigos a terceros.

Los subbots utilizan el despachador habitual de mensajes y el flujo `.stickeraudio`/`.stickercanal`. Antes de abrir el servicio a personas desconocidas, es indispensable auditar los demás comandos del repositorio para confirmar que no den acceso a funciones owner, almacenamiento, tokens o archivos. No se considera aislamiento de seguridad completo. La cuenta de cada subbot debe tener permisos para publicar en el canal elegido.

## Editor de stickers con ngrok (sin cambios)

El editor del proyecto se expone desde la máquina que ejecuta KennyBot, con ngrok al puerto HTTP `3197`:

```powershell
ngrok http 3197
```

En el archivo `.env` del proyecto (privado):

```dotenv
STICKER_EDITOR_HOST=127.0.0.1
STICKER_EDITOR_PORT=3197
STICKER_EDITOR_PUBLIC_URL=https://EL-DOMINIO-REAL-QUE-TE-DIO-NGROK.ngrok-free.dev
```

No publiques las sesiones ni el panel de administración. Reinicia KennyBot tras cambiar las variables. La ejecución de FFmpeg y Baileys sigue en la computadora/servidor: ngrok solo abre un túnel HTTP. Migrar más adelante el frontend a Vercel requerirá mantener un backend independiente.

## Pruebas

Con Node.js instalado, el paquete incluye `test/selftest.js`, que prueba en aislamiento los menús, permisos, selección y eliminación (no se conecta a WhatsApp). La instalación y la sintaxis se han probado sobre copias de `index.js` conocidas, no con cuentas reales ni en un despliegue operativo.

Si el enlace QR no llega, revisa `npm install qrcode`, los logs y la versión de Baileys. Si el remitente llega solo en formato `@lid` no resoluble, el módulo rechaza acciones de administración por seguridad. La sesión QR puede necesitar eliminarse desde `.delsubbot` si la vinculación expira.

## Revertir

Detén KennyBot. Restaura `index.js.backup-subbots-v2-*` y, si existía, `privateSubbots.js.backup-subbots-v2-*` desde el directorio `src/system/`. No elimines `sessions` hasta decidir si vas a conservar las vinculaciones.
