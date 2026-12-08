# ASEN — Traspaso de sesión

**SHA:** `9ad262190549c745ff48fa803a3978a53be51fd7` · **Rama:** `development/asen-local` · **PR:** #192
**Estado:** árbol limpio, remoto sincronizado, `globalFull:false`.

## 1. Lo cerrado con evidencia

| Tema | Evidencia |
|---|---|
| R1 decisión natural (OpenAI `gpt-6.1-sol`) | `RESULTADOS-PRUEBAS.md` R18 · `scripts/r1-natural-local.mjs` |
| B5 checkpoint ligado a descriptor | `cce8808` · `tests/native-review-checkpoint-substitution.test.ts` |
| Recibo: atómico, sin symlink, CAS entre procesos | `624f4ad`, `cfed343` |
| Aislamiento Git en lease, worktrees y `worktree add` | `bb8ccaa`, `0e528b5` |
| Riesgos 4/5 explícitos (`concurrent_shared_state`) | `6471dc8` · `tests/odd-routing.test.ts` |
| Independencia de jueces (mismo fabricante permitido; diversidad opt-in) | `61b21e98` · ADR-0004 · `tests/judgment-day.test.ts` |
| Matriz Pi 1.6.0 sin mezclar versiones | `bf6e858` · `tests/flow-closure-evidence.test.ts` |
| Host: colisiones de alias y `codegraph` resueltas | `8bf5f31b`, `b592297b` |
| CodeRabbit: fixtures con `GIT_DIR` aislado | `4033468a` |

## 2. Bloqueo principal — revisión de workspace en Windows

Medido, no supuesto:

- `captureWorkspaceReviewProjection` tarda **113 s** en este repositorio (~1.800 archivos) frente a un presupuesto de **15 s** (`review-tree-inspection.ts:52`).
- Reporta **21 archivos falsos** como modificados por CRLF.

**Enfoques ya probados y descartados (no repetir):**

| Intento | Por qué falla |
|---|---|
| `git diff --name-only` | Ejecuta filtros configurados por el repositorio; rompe `workspace-review-projection.test.ts:252` |
| `git ls-files -m` para limitar lecturas | No detecta cambios con fecha/tamaño manipulados; rompe la prueba de drift |
| Bucle `git hash-object` por archivo | ~1 proceso por archivo; minutos |

**Camino correcto pendiente:**

1. **CRLF**: normalizar siempre que el worktree sea `crlf`/`mixed` y los atributos no declaren `-text` (hoy está condicionado a `core.autocrlf` en `normalizeNativeGitText`). Comparar contra el blob del índice.
2. **Rendimiento**: perfilar antes de tocar. Sospecha: `assertSafeAncestors` hace varios `lstat` por archivo y cada lectura pasa por el antivirus. Medir con contadores antes de optimizar; considerar hash paralelo acotado o caché por `(dev,ino,size,mtime)` **con revalidación** para no perder el drift.
3. **Presupuesto**: subirlo solo después de medir; si el coste real baja a segundos, 15 s puede bastar.

## 3. R3 — automatización sin intervención

Hoy `/asen-review` exige TUI. Un conductor RPC que responda el consentimiento **está prohibido** (simula al operador).

Diseño legítimo a implementar:

- variable `ASEN_EVIDENCE_AUTHORIZATION=<id>` presente y un archivo de autorización firmado por el propietario,
- el comando, solo en ese modo, registra `authorizedBy:"owner-declared"`, `authorizationId` y fecha en el informe y el recibo,
- sin esa variable, sigue exigiendo TUI,
- prueba: sin autorización → bloqueo; con autorización → ejecuta; con autorización caducada → bloqueo.

## 4. Siguiente por equipos

| Equipo | Primera tarea |
|---|---|
| A | Perfilar la proyección (contadores), luego CRLF y coste |
| B | Arnés R2 sin Proxy (copiar el patrón de `r1-natural-local.mjs`) |
| C | Revisar los 16 hilos de CodeRabbit contra el código actual |
| D | Métricas de Pi: tokens/caché/coste desde el evento `message_end` |
| E | Completar E4/F y actualizar los 30 puntos |

## 5. Pendiente del propietario

- Autorización de gasto para R5/R6 (la vigente cubría R1–R4).
- Rotar la clave de Qwen expuesta en `models.json`.
- Aprobación del camino de evidencia para R3 (punto 3).

## 6. Perfilado de la proyección (09/12/2026) — causa raíz aislada

Medición instrumentada: **115 s**, de los cuales **109 s son 1.799 llamadas a Git**.

- `normalizeNativeGitText` recorre **todos** los candidatos y lanza `git ls-files --others --eol` por cada uno. La guarda (`objectId===""`) no aísla las altas: acaba ejecutándose una vez por archivo.
- **Arreglo exacto:** pasar `request.intendedUntracked` a `normalizeNativeGitText` y recorrer solo esas rutas. Con 0–1 altas, el coste cae a ~2 s (medido sin normalización).
- **CRLF:** `git ls-files --eol` reporta `i/lf w/mixed` en los archivos que edité con PowerShell; con `autocrlf=true` Git los considera limpios. Hay que permitir `mixed` cuando `attrs` no contenga `-text`.
- **Descartado:** `ls-files -m` (no detecta drift con fecha/tamaño manipulados) y `git diff` (ejecuta filtros del repositorio).
- Todo esto quedó **revertido**: el árbol está limpio en `bf3a151` y las 17 pruebas de proyección pasan.

Contexto agotado en esta sesión; la siguiente debe aplicar los dos cambios anteriores (≈20 líneas) y medir.
