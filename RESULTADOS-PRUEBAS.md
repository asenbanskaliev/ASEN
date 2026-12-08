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

## R5 — Pendiente de ejecutar hoy

- Suite completa tras la corrección (en curso; se anexa al terminar).
- `npm run check` (auditorías de paridad, skills y memoria).
- Pruebas reales locales con Pi: arranque, RPC, recuperación y permisos.

## Regla de registro

Cada entrada futura indica: comando exacto, SHA, resultado observado y si la prueba consumió proveedor. Una salida verde sin el paso de inferencia ejecutado no acredita un ensayo real.
