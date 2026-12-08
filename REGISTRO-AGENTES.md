# ASEN — Registro de agentes y coordinación

**Actualizado:** 08/12/2026

## 1. Topología de trabajo

Un solo árbol de trabajo local (`C:\ASEN-DEVELOPER`, rama `development/asen-local`). Los equipos se reparten **superficies de edición disjuntas**; si dos equipos necesitan el mismo archivo, se ejecutan en serie y el propietario de la integración es el orquestador.

Un worktree Git adicional sólo se crea cuando un equipo necesita una base distinta o cuando dos equipos requieren el mismo archivo.

## 2. Equipos

**Limitación real del entorno (08/12/2026):** la herramienta de delegación del runtime está denegada (`Permission denied: subagent`; el permiso `task` del agente orquestador no aplica a OpenCode 2.x). Los equipos no pueden ejecutarse como subagentes en esta sesión. El trabajo se ejecuta en línea por el orquestador, respetando las mismas superficies y el mismo registro. Para habilitar la ejecución paralela hay que autorizar `subagent` en la configuración de OpenCode del propietario.

| Equipo | Ámbito | Superficie principal | Estado |
|---|---|---|---|
| A — Arquitectura y consolidación | Recuperación de ramas, conflictos, coherencia | `docs/`, raíz, `odd/tasks/` | activo |
| B — Pi y ejecución de agentes | Sesiones, RPC, permisos, Writers, procesos | `src/runtime/`, `extensions/`, `src/session/` | activo |
| C — Calidad y revisión | Pruebas, revisores, seguridad, regresiones | `tests/`, `src/review/`, `src/verify/` | activo |
| D — Memoria y contexto | Tokens, memoria persistente, CTX-3/CTX-6 | `src/memory/`, `src/skills/context.ts` | activo |
| E — Integración y aceptación | Pruebas integrales, matriz 30 | `src/delivery/`, `RESULTADOS-PRUEBAS.md` | activo |

## 3. Reservas vigentes

| Elemento | Propietario | Nota |
|---|---|---|
| `src/runtime/agents/background-job-journal.ts` | A (cerrado) | corrección `EPERM` en Windows, verificada 14/14 ×3 |
| `src/runtime/agents/*` | B | no editar desde otros equipos |
| `src/memory/*` | D | no editar desde otros equipos |
| `tests/*` | C | nuevas pruebas por comportamiento, con dueño explícito |
| Raíz (`*.md`) | A | este registro y los documentos de estado |

Una superficie sólo se libera cuando el equipo informa cierre con evidencia.

## 4. Reglas de coordinación

1. Sin escritores paralelos sobre el mismo archivo.
2. El orquestador es el único que hace `git commit`, `git checkout` y operaciones de rama.
3. Cada equipo entrega: resumen, archivos tocados, comandos ejecutados y resultado observado.
4. Los hallazgos que no pertenezcan al ámbito de un equipo se anotan en `PENDIENTES.md`, no se corrigen de paso.
5. Ningún equipo publica en remoto ni ejecuta modelos reales sin autorización explícita.

## 5. Historial de tandas

| Fecha | Tanda | Resultado |
|---|---|---|
| 08/12/2026 | T0 — Recuperación y baseline | clon completo, base `30836b9`, `npm ci`, typecheck OK, suite 425/426 |
| 08/12/2026 | T1 — Corrección del diario en Windows | `EPERM` corregido con reintento acotado; 14/14 ×3 |
| 08/12/2026 | T2 — Auditoría de 276 ramas y 178 PR | clasificación en `PLAN-CONSOLIDACION.md` |
| 08/12/2026 | T3 — Revalidación 01–18 | cuatro auditorías con evidencia `archivo:línea`, anexos A–D de la matriz |
| 08/12/2026 | T4 — Prueba de integración del Verifier | `tests/e3-verificador-bloqueo-dispatcher.test.ts`: bloqueo real sin consentimiento ni agente |
