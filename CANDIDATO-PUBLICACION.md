# ASEN — Candidato de publicación local

**SHA:** `bf6e858` (rama `development/asen-local`, PR #192) · **Versión del paquete:** `0.1.0`
**Estado:** candidato **técnico** verificado en Windows. No es un release publicado ni declara `globalFull:true`.

## Qué incluye

Correcciones sobre el candidato `30836b9`:

- `EPERM` de Windows al reemplazar el diario de trabajos (escritura y reclamo de reintento).
- Checkpoint de revisión ligado a la identidad del descriptor (B5/M4).
- Recibo de revisión: escritura atómica, rechazo de symlink, CAS entre procesos y lectura acotada.
- Aislamiento de Git en lease de escritura y worktrees (`GIT_DIR`/`GIT_WORK_TREE` no redirigen).
- Compatibilidad con Node 26 en dos pruebas que usaban una opción eliminada.
- Selección de matriz Pi por versión (1.2.0 o 1.6.0, sin mezclar).
- Tiempo observado del padre en métricas (`observedElapsedMs`, `timedTurns`).
- Prueba de integración que demuestra el bloqueo del Verifier en el dispatcher real.

## Requisitos

| Elemento | Versión |
|---|---|
| Node.js | >= 22.19.0 (probado también en 26.13.1) |
| npm | incluido con Node |
| Pi | `@earendil-works/pi-coding-agent@^1.6.0` (instalado desde el lock) |
| Git | 2.54 o superior |
| SO | Windows probado; Linux/macOS por CI |

## Instalación desde cero

```powershell
git clone https://github.com/asenbanskaliev/ASEN.git C:\ASEN
Set-Location C:\ASEN
git checkout development/asen-local
npm ci --no-audit --no-fund
npm run build
node dist/cli.js --version        # debe imprimir 0.1.0
```

## Verificación rápida (sin proveedor, sin coste)

```powershell
npm run typecheck                  # 0 errores
npm run audit:parity               # y las otras siete auditorías
node dist/cli.js --home "$env:TEMP\asen-home" doctor
npm run verify:pack                # PACK_ENV_BOUNDARY_PASS, 0 invocaciones de modelo
```

## Ejecución en Pi (host real, sin modelo)

```powershell
pi --agent-dir "$env:TEMP\asen-agent" --no-session --no-tools `
   --extension "C:\ASEN\extensions\asen.ts" --mode json -p "/asen-help"
```

Arranca una sesión y carga la extensión. Para uso interactivo normal:

```powershell
pi --extension "C:\ASEN\extensions\asen.ts"
```

o instala el paquete y deja que Pi descubra la extensión:

```powershell
pi install C:\ASEN
pi list
```

## Suite completa en Windows

```powershell
$env:ASEN_TEST_CHUNK_TIMEOUT_MS="3600000"
$env:ASEN_TEST_OVERALL_TIMEOUT_MS="7200000"
npm test
```

Resultado de referencia en `bf6e858`: **exit 0 · 17 bloques · 5183 pruebas · 5108 correctas · 0 fallos · 75 omitidas declaradas**.

## Limitaciones conocidas (no ocultas)

- `globalFull:false`: ninguna fila se declara aceptada con modelos reales.
- E4/F no existen: requieren proveedores y auditoría independiente.
- Objetivo 18: sólo hay matriz **sin modelos**; falta la de modos con inferencia.
- Windows sin privilegios de symlink omite esas pruebas (declarado).
- `opencode.json` de la raíz es configuración local del entorno, no forma parte del paquete.

## Qué NO hacer con este candidato

- No fusionar en `main` sin CI/Release Gate del SHA exacto y autorización.
- No declarar `globalFull:true`.
- No presentarlo como paridad completa con la referencia.
