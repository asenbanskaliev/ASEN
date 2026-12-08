# ASEN — Resultados de pruebas

**Actualizado:** 08/12/2026 · **Rama:** `development/asen-local` · **SHA base:** `30836b9` + cambios locales

## Entorno

Windows · Node 26.13.1 · npm 12.2.1 · Git 2.54.0 · Pi 1.6.0 instalado desde el lock del proyecto.

## R1 — Baseline del candidato (sin cambios)

```
npm ci                    → 129 paquetes, exit 0
npm run typecheck         → exit 0
npm test                  → pass 425 · fail 1 · skipped 5 · duración 52,4 s
```

Fallo observado:

```
tests/background-job-journal.test.ts
serializes journal updates from independent Pi processes without losing records
Error: EPERM: operation not permitted, rename
  'C:\...\asen-job-journal-concurrent-GbiS0k\jobs.json.tmp-18092-...'
  -> 'C:\...\asen-job-journal-concurrent-GbiS0k\jobs.json'
at BackgroundJobJournal.writeRows (src/runtime/agents/background-job-journal.ts:132)
```

**Diagnóstico:** defecto real de Windows, no del entorno. `writeRows` usa `renameSync` sobre un destino que otro proceso puede tener abierto en ese instante (los lectores no participan del bloqueo del diario). En Windows eso devuelve `EPERM` en lugar de sustituir el archivo.

## R2 — Corrección aplicada

`src/runtime/agents/background-job-journal.ts`:

- Se añade `commitTemporaryFileSync`, con el mismo esquema acotado ya vigente en `src/io/atomic-write.ts`: reintentos 10/20/40/80/160/320 ms sólo en `win32` y sólo para `EPERM`, `EACCES` o `EBUSY`.
- `writeRows` lo usa en lugar de `renameSync` directo. No cambia el formato, el bloqueo, los límites ni la semántica de durabilidad.

```
npx tsc --noEmit                                   → exit 0
npx tsx --test tests/background-job-journal.test.ts → 14/14, tres ejecuciones consecutivas
```

## R3 — CI del SHA exacto (remoto, evidencia heredada)

Run `47091521579` sobre `30836b9`: `test` (Windows shards 0–3), `test` (Ubuntu, macOS), `package` (tres sistemas), `pi-support-matrix` (tres sistemas), `architecture`, `compromisar`, `pi-runtime-evidence`, `test-shard-coverage` → **pass**. Sólo quedan en `skipping` los trabajos que requieren proveedor (`t04-t05-live-nvidia`, `t05-r4-audit`, `r4-integrated-evidence`, `authenticated-free-model`, `t06-nvidia-free-api`).

Eso acredita CI, no aceptación funcional.

## R4 — Auditoría de ramas

Ver `PLAN-CONSOLIDACION.md`. Datos crudos en `.local-evidence/branch-audit.csv`, `branch-pr-join.csv` y `branch-cherry.csv` (locales, ignorados por Git).

Hallazgo de seguridad: 12 ramas `coordination/asen-t16-*-once-*` contienen commits que eliminan el árbol completo. Verificado con `git ls-tree` (sólo 5 archivos en la raíz) y `git diff --shortstat` (1.807–1.811 archivos, 233.900 borrados).

## R5 — Compilación, CLI y doctor (08/12/2026)

```
npm run build                          → exit 0
node dist/cli.js --version             → 0.1.0, exit 0
node dist/cli.js --home <.local-evidence\home> doctor → exit 0
  schema asen.installation-doctor/v1
  collection.status = complete, confidence = metadata-only, atomic = false
  managed.inspection.status = absent, runtimeReady = false
  pi.kind = bundled, confidence = configured-only
```

El doctor confirma que la CLI arranca en Windows y que **no** hay instalación gestionada: `runtimeReady:false` es el valor correcto, no un fallo.

## R6 — Auditorías del repositorio (08/12/2026)

```
npm run check:import-cycles      → exit 0
npm run audit:parity             → exit 0
npm run audit:skills             → exit 0
npm run audit:skill-parity       → exit 0
npm run audit:memory-parity      → exit 0
npm run audit:ecosystem          → exit 0
npm run audit:upstream-boundary  → exit 0
npm run audit:ef-plan            → exit 0
```

## R7 — Suite completa tras la corrección

Primer intento: **abortado por el propio watchdog del runner**, no por un test.

```
TEST_RUNNER_TIMEOUT owner=test-runner scope=chunk chunk=remaining-6
  elapsed_ms=600138 limit_ms=600000 cleanup=confirmed
exit 124
```

Causa: el runner (`scripts/run-tests.mjs`) limita cada chunk a 600 s (`chunkMs`) y el total a 1.800 s (`overallMs`). En esta máquina, dos pruebas del chunk duran 258 s y 205 s («ODD nativo 2+1: approved / approved-legacy»), de modo que el presupuesto se agota antes de terminar. Antes de eso, todas las pruebas ejecutadas pasaron; los mensajes `fatal: update_ref failed ... .lock` son salida esperada de fixtures que simulan contención de Git y no fallan la prueba.

Segundo intento con presupuesto ampliado, sin tocar el runner ni los tests: **completó con exit 1**.

```
ASEN_TEST_CHUNK_TIMEOUT_MS=1800000 ASEN_TEST_OVERALL_TIMEOUT_MS=5400000 npm test
→ 2 fallos, ambos en tests/delivery-conflict-markers.test.ts
   · "an untracked file staged by add in the same command is read from the worktree" (línea 126)
   · "sequencer --continue is checked while other sequencer shapes are not" (línea 161)
```

Diagnóstico: **no son defectos de producto ni relación con el cambio**. El mismo archivo, ejecutado aislado, da **16/16**:

```
npx tsx --test tests/delivery-conflict-markers.test.ts → tests 16 · pass 16 · fail 0 · 66,6 s
```

Ambas pruebas afirman que la guarda **bloquea**; la guarda falla abierta cuando su propio presupuesto de tiempo se agota («an exhausted time budget ... lets the command run»). Bajo la carga de cuatro shards en paralelo, el presupuesto se agota y la guarda devuelve `undefined`, que es exactamente lo observado. Hallazgo real: **esas dos pruebas son sensibles a la carga**, no fallan por lógica.

Conclusión del corte: suite no verde en una sola pasada por dos pruebas sensibles a carga; el resto del conjunto ejecutado pasó. No se declara verde global.

## R9 — Arranque real de Pi con la extensión ASEN (08/12/2026)

```
pi --version                          → 1.7.0 (global; el proyecto fija ^1.6.0)
pi --agent-dir .local-evidence\pi-agent --no-session --no-tools \
   --extension C:\ASEN-DEVELOPER\extensions\asen.ts --mode json -p "/asen-help"
  → exit 0, sesión creada ({"type":"session","version":3,...}), sin error de carga
pi ... --mode text -p "/asen-help"    → exit 0, sin salida de comando
```

Observado: Pi 1.7.0 **carga la extensión ASEN y abre sesión** sin fallo, con configuración aislada (`--agent-dir`), sin sesión persistente y sin herramientas. Aviso esperado: `No models available` (no hay proveedor autenticado en el home aislado).

**Límite honesto:** esto acredita carga e inicio del host, **no** el registro observable de comandos ni el recorrido funcional. En modo `-p` el comando no produce salida. La matriz 3 sistemas × 4 modos del objetivo 18 sigue pendiente.

Riesgo abierto: desajuste de versión mayor menor entre Pi global (1.7.0) y el pin del proyecto (1.6.0); cualquier prueba con Pi debe declarar la versión usada.

## R10 — Pendiente de ejecutar hoy

- Pruebas reales locales con Pi: RPC, recuperación, permisos.
- `npm run verify:pack` y `release:check` antes de cualquier publicación.

## Regla de registro

Cada entrada futura indica: comando exacto, SHA, resultado observado y si la prueba consumió proveedor. Una salida verde sin el paso de inferencia ejecutado no acredita un ensayo real.
