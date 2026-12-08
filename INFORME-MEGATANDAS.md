# ASEN — Informe de seguimiento por megatanda

**Actualizado:** 08/12/2026 · **Rama:** `development/asen-local` · **PR:** #192 · `globalFull:false`

## Megatanda A — Auditoría y consolidación

| Objetivo | Estado anterior | Mejoras implementadas | Pruebas | Resultados | Pendientes | Bloqueos | Evidencias |
|---|---|---|---|---|---|---|---|
| PR #192 auditado | draft, CI omitida | Marcado listo → dispara CI y Release Gate por el mecanismo previsto (`ready_for_review`) | CI completa + Release Gate en curso | CI rápida y Phase 0 en verde | Esperar veredicto | — | runs `48077721515`, `48077721646` |
| Revalidar base | 5.183/5.108 local | Repetido sobre árbol commiteado | `npm test` | exit 0 · 0 fallos · 75 omitidas | — | — | `RESULTADOS-PRUEBAS.md` R16 |
| Ramas y PR | 276 ramas · 178 PR | Clasificación por estado de PR y detección de ramas destructivas | auditoría git | 120 fusionadas · 19 cerradas · 38 abiertas | PR #180–191 por revisar | — | `PLAN-CONSOLIDACION.md` |
| Divergencia con `main` | main 30/10 | No se fusiona; el PR apunta a la rama del #179 | — | sin pérdida de historial | conciliación futura | decisión del propietario | PR #192 base |

## Megatanda B — Flujo de agentes

| Objetivo | Estado | Evidencia | Pendiente |
|---|---|---|---|
| 12 Revisión completa | PRESENTE | `review-acceptance.ts:64-160`, recibo HMAC | recibo firmado real |
| 13 Dos jueces | PARCIAL | `judgment-day.ts:29-32`, `dual-rejudgment.ts:28-29` | ledger durable no cableado; diversidad de proveedor |
| 16 Métricas | PRESENTE, medición parcial | `flow-metrics.ts:3,22-27`; **nuevo** `observedElapsedMs` y `timedTurns` del padre | serie A/B real |
| 17 Recorrido integral | PREPARADO | `flow-closure-evidence.ts:113-164` | E4/F inexistentes; proveedor real |
| Ad. 10 Verificación | PRESENTE | `verifier.ts:27-53,90-99` | evidencia `review` exige Pi real |

## Megatanda C — Seguridad y revisión

| Punto | Decisión | Estado |
|---|---|---|
| Riesgos 4 y 5 | Sin decisión: endurecer exige datos de uso real | **ABIERTO** (D-A9) |
| Independencia de jueces | Identidad distinta ≠ proveedor distinto | **ABIERTO** (D-A10) |
| Ledger de dos rondas | Existe, sin consumidor de producción | **ABIERTO** (D-A11) |
| `routineWaiver` vs ayuda | **FALSO POSITIVO**: la ayuda dice «when the host guard admits it» y el código lo implementa (`primary-tool-policy.ts:140-146`, `asen.ts:1452`) | **CERRADO sin cambio** |
| Job de cierre sin ensayo | **FALSO POSITIVO parcial**: exige 12 celdas reales; 16/17 bloqueados es el diseño correcto en CI | **CERRADO sin cambio** |
| Sustitución de checkpoint | Corregido: lectura ligada al descriptor | **CERRADO** |

| Aislamiento Git en lease y worktrees | `git` se llamaba con entorno ambiente: un `GIT_DIR` heredado redirigía la comprobación | **CERRADO** (`bb8ccaa`): `isolatedGitEnvironment` + `core.fsmonitor=false` + EOL explícito; prueba con `GIT_DIR` trampa |
| Credenciales y aislamiento | Sin defecto observado en la auditoría estática | revisión en curso |

## Megatanda D — Memoria, contexto y rendimiento

| Punto | Estado | Evidencia |
|---|---|---|
| CTX-3 deduplicación | PRESENTE | `sqlite-store.ts:13,44,235-241` (ventana 15 min) |
| CTX-6 selector reversible | PRESENTE | `asen.ts:140,202-204,2995`; `plan-context.test.ts:54-91` |
| PR #180–182 | Pendiente de comparar con la implementación actual | — |
| Medición de tokens | AUSENTE | requiere serie comparable |

## Megatanda E — Compatibilidad y aceptación

| Punto | Estado anterior | Mejora | Resultado |
|---|---|---|---|
| Objetivo 18: 1.2.0 vs 1.6.0 | Gate exigía 1.2.0 literal | Matriz exige **una única versión soportada** (1.2.0 o 1.6.0); mezclar bloquea | `flow-closure-evidence.test.ts` 8/8 |
| Instalación | `verify:pack` PASS | 712 archivos, 11 comandos RPC, 17 herramientas, 0 invocaciones de modelo | R17 |
| E4/F | AUSENTE | — | **ABIERTO**: no existen scripts ni workflow |
| Matriz 3×4 con modelos | PARCIAL | — | requiere proveedor |

## Regla aplicada

Ningún objetivo se ha elevado por CI verde ni por existir código. Los cierres de esta tanda son sólo los que tienen prueba observada.


