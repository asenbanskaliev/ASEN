# ASEN — Matriz de 30 objetivos (18 + 12)

**SHA evaluado:** `30836b90f931c679b5c6fc22bc42efd2f2da8691` · **Fecha:** 08/12/2026
**Estado global:** `globalFull:false`

## Cómo leer esta matriz

- **Implementación**: el flujo y sus salvaguardas existen en el árbol de la base. Heredado del corte canónico del 25/11 y **pendiente de revalidación de código** (tarea P-01 de `PENDIENTES.md`); no se declara aquí como verificado hoy.
- **Automatizado**: lo que cubren pruebas y CI. Hoy: typecheck correcto y suite local 425/426 correctas antes del arreglo del diario; CI del SHA exacto en verde (ver `RESULTADOS-PRUEBAS.md`).
- **Falta**: la evidencia que aún no existe. Una prueba omitida o simulada **no** cierra una fila.

Ninguna fila se eleva por una CI verde. Un ensayo real aislado acredita sólo lo ensayado.

## 18 objetivos originales

| Nº | Objetivo | Implementación | Automatizado | Falta para cerrar |
|---:|---|---|---|---|
| 01 | Decidir cuándo ASEN resuelve y cuándo delega | Presente: ruta ODD y decisión natural | CI + pruebas sin proveedor | Decisión natural en Pi real: caso simple, ambiguo y de riesgo alto |
| 02 | Dos modos: normal y delegación completa | Presente: perfiles y veto de escritura del padre | Pruebas de perfiles | Cambio de perfil durante una sesión Pi real |
| 03 | Investigar sólo cuando hace falta | Presente: Explorer con presupuesto | Pruebas de admisión y presupuesto | Turno real de Explorer y utilidad del contexto, sin duplicar lanzamientos |
| 04 | Separar tareas y dependencias | Presente: unidades ODD y sucesoras | Pruebas de partición | Recorrido natural con 2 independientes + 1 dependiente |
| 05 | Dos agentes de escritura simultáneos | Presente: sesiones nativas, worktrees y recibos | CI; prueba de flujo paralelo sin modelos | Lote desde petición natural con dos Writers reales |
| 06 | Pedir ampliación sin conceder permisos | Presente: ámbito fijado y rechazo de cambio | Pruebas negativas | Intento real de ampliación con consentimiento nuevo |
| 07 | Recibir cada resultado una sola vez | Presente: diario, conciliación y aviso monotónico | Regresión de recibos | Recuperación padre-hijo real sin duplicados |
| 08 | Continuar tras un fallo seguro | Presente: reanudación ligada a recibos | Pruebas de recuperación firmada | Recuperación natural real sin repetir escrituras inciertas |
| 09 | Cambiar de modelo cuando falla | Presente: alternativas y clasificación de errores | Pruebas de clasificación y límites | 429, credenciales y alternativa observada en servicio real |
| 10 | Usar el modelo principal del perfil | Presente: selección exacta y persistencia | Pruebas de selección | Recibo Pi real tras reanudación |
| 11 | Verificar según los riesgos del cambio | Presente: verificación E3 y criterios proporcionales | Pruebas de admisión | Recorrido real de revisión proporcional |
| 12 | Una revisión completa del cambio | Presente: candidato, recibo y aceptación separada | Pruebas del ciclo | Revisión real e intervención humana de aceptación |
| 13 | Dos jueces y correcciones limitadas | Presente: dos jueces, Fix Agent, límite de rondas | Pruebas de identidad y recuperación | Dos respuestas de proveedor independientes y Fix real |
| 14 | Preguntar lo imprescindible y seguir | Presente: aclaración con límite de preguntas | Pruebas de cancelación | Pregunta, respuesta y continuación en Pi real |
| 15 | Seguridad y control de cambios | Presente: permisos exactos, aislamiento Git, consentimientos | CI Windows/Linux/macOS + Release Gate | Comprobar límites en recorridos reales con modelos |
| 16 | Medir tiempos, tokens, calidad y costes | Presente: métricas padre/hijos/jueces; ausencias como desconocidas | Pruebas de extracción y sumas | Medición real comparable; el coste facturado no se infiere |
| 17 | Recorrido completo con modelos reales | Preparado: escenarios E1–E3 | CI sin modelos | E1, E2 completo, E3 integrado, E4/F y aceptación en el mismo SHA |
| 18 | Compatibilidad real de Pi | Presente: integración de host y matriz de tres sistemas | CI Windows/Linux/macOS; Pi 1.2 PASS | Matriz de modos que requieren modelos; revalidar sobre el SHA actual |

## 12 puntos adicionales

| Nº | Punto | Implementación | Automatizado | Falta para cerrar |
|---:|---|---|---|---|
| 01 | Modos | Presente: normal y delegación completa | CI | Cambio de perfil Pi real |
| 02 | Decisión automática | Presente: ruta ODD conectada a la petición | CI | Decisiones Pi justificadas en casos reales |
| 03 | Independencia | Presente: unidades y revisión con identidad canónica | CI | Solape de agentes elegido por el orquestador |
| 04 | Explorer | Presente: arranque único, presupuesto y contexto acotado | CI | Turno real y evidencia de contexto útil |
| 05 | Unidades ODD | Presente: Todo, dependencias, reclamación | CI | Ejecución real de extremo a extremo |
| 06 | Hijos automáticos | Presente: sesiones nativas sólo tras preflight | CI | Creación real desde el padre Pi |
| 07 | Dos Writers | Presente: dos Writers con permisos aislados | CI | Dos modelos reales en paralelo desde el flujo natural |
| 08 | Permisos | Presente: consentimiento exacto por candidato, tarea y ámbito | CI | Consentimiento real y rechazo de ampliación |
| 09 | Continuidad | Presente: recibos, recuperación firmada | CI | Fallo/reinicio real sin repetir trabajo |
| 10 | Verificación | Presente: Verifier, jueces y Fix Agent condicionados | CI | Dos identidades de proveedor y corrección real |
| 11 | Contexto | Presente: selección modular y métricas de uso | CI | Medición de tokens y calidad en la misma tarea |
| 12 | Aceptación | Preparada: matriz, puertas E1–E4/F | CI del SHA exacto | Ensayos reales y dictamen sobre un único SHA |

## Aportes del candidato `30836b9` respecto del corte del 25/11

- **P04** recuperación de agentes bajo bloqueo transaccional (PR #153/#165/#166/#167/#168/#169), con cierre técnico y retirada de ensayos NVIDIA.
- **CTX-3** (PR #176): evita repeticiones exactas en memoria del proyecto.
- **RPC** (PR #177): estabiliza la prueba RPC de Pi y separa arranque de interacción.
- **CTX-6** (PR #178): selector reversible de la guía de contexto.
- **M3/M4** (PR #163): consolidación de recuperación y revisión sobre M1/M2.

Estos aportes elevan la **implementación**, no la aceptación real. Las filas con capa de proveedor siguen esperando ensayo auténtico.

## Anexo A — Revalidación de código 01–05 y adicionales 01–03 (08/12/2026)

Auditoría estática con evidencia `archivo:línea` sobre `30836b9`. Sin ejecución de pruebas (el explorador no tenía shell).

| Nº | Estado | Evidencia | Falta real |
|---:|---|---|---|
| 01 | PRESENTE | `src/flow/odd-routing.ts:313-335` (precedencia incident>verify>plan>orchestrate>direct); `src/orchestration/orchestrator.ts:122-157`; `src/runtime/lifecycle/plan-dispatcher.ts:227-230` (rechaza Worker si la ruta no es `orchestrate`) | Prueba de integración de que una ruta `plan` no despacha tras reinicio |
| 02 | PRESENTE | `src/runtime/lifecycle/profiles.ts:4,26-32` (`organic`/`full-delegation`); `orchestrator.ts:125-135`; `src/security/primary-tool-policy.ts:112-121` (padre sin edit/write/shell) | Sólo nomenclatura: «normal» = `organic` |
| 03 | PARCIAL | `src/runtime/agents/explorer-budget.ts:2-3,23-41` (3 consultas / 40 KiB); `orchestrator.ts:144-150` (Explorer sólo en `incident`); `src/agents/pi-agent-tools.ts:66,175-180` | El presupuesto del **padre** es guía (`src/runtime/ui/request-guidance.ts:114`), no límite duro |
| 04 | PRESENTE | `odd-routing.ts:15-22,190-207,239-275` (dependencias, ciclos, partición topológica); `src/runtime/lifecycle/odd-unit-plan.ts:54-105` | Depende de que el modelo declare `taskUnits` y `writePaths` (`natural-plan-tool.ts:97-99`) |
| 05 | PRESENTE | `src/runtime/agents/parallel-worktrees.ts:70-112` (2–4 unidades, ámbitos disjuntos, fuente pinneada); `workspace-writer-lease.ts:22` | Dos techos de concurrencia: 2 raíces en la partición automática vs 4 unidades manuales |
| Ad. 01 | PRESENTE | `src/security/permission-mode-policy.ts:5,7-38` (`normal`/`auto`/`yolo`/`super-yolo`) | — |
| Ad. 02 | PRESENTE | `src/security/primary-tool-policy.ts:95-109,123-126`; `src/security/auto-permission-reviewer.ts:10,58-107` | Falta prueba de degradación si el clasificador falla en caliente |
| Ad. 03 | PARCIAL | `auto-permission-reviewer.ts:6-9,85-95` (llamada separada, sin herramientas) | La independencia es estructural: usa `ctx.model`, el **mismo modelo** del padre (`:58`) |

Riesgos abiertos: independencia de modelo en Auto; `estimatedMinutes` declarado por el modelo habilita o suprime la orquestación (`odd-routing.ts:207`); en `full-delegation` sin runtime de agentes no queda camino de escritura (falla cerrado, confirmar intención).

## Anexo B — Revalidación de código 06–10 y adicionales 04–07 (08/12/2026)

Auditoría estática con evidencia `archivo:línea`. Sin ejecución de pruebas (el explorador no dispone de shell en este host).

| Nº | Estado | Evidencia | Falta real |
|---:|---|---|---|
| 06 | PRESENTE | `src/runtime/lifecycle/route-command.ts:59-79` (`needs-scope-approval`, `scopeAuthorization:"not-granted"`); `src/agents/pi-process-runner.ts:258-269` (recibo exacto sólo en `writeSurfaces`) | Intento real de ampliación con consentimiento nuevo |
| 07 | PRESENTE | `src/runtime/agents/agent-notification-journal.ts:116-159,183-195` (registro idempotente, claim antes de enviar); `extensions/asen.ts:1140-1187`; `agent-terminal-delivery.ts:15-35` | Recuperación padre-hijo real sin duplicados |
| 08 | PRESENTE | `src/runtime/agents/authorized-write-recovery.ts:39-64` (`completed/do-not-replay`, `pending`, `uncertain`); `background-job-journal.ts:53,73-110` | Recorrido natural real con proveedor |
| 09 | PRESENTE | `src/runtime/model-fallback-policy.ts:3-29,33-34,52-66,103-185`; `pi-process-runner.ts:676-691`; `parent-model-fallback.ts:85-108` | 429 y credenciales contra servicio real |
| 10 | PRESENTE | `src/runtime/lifecycle/profiles.ts:21-23`; `plan-dispatcher.ts:103-125`; `interrupted-explorer-continuation.ts:67-74` | Recibo de modelo real tras reanudación |
| Ad. 04 | PRESENTE | `explorer-budget.ts:2-3,33-36`; `agent-runtime.ts:88-100` (arranque único por `dedupeKey`) | Turno real con contexto útil |
| Ad. 05 | PRESENTE | `odd-unit-plan.ts:70,98`; `executable-plan.ts:84-96`; `parallel-child-plan-claims.ts:52-71` | Ejecución completa extremo a extremo |
| Ad. 06 | PRESENTE | `parallel-native-child-plans.ts:34,93,104,118-121`; `pi-native-child-session.ts:15-30` (`grantsAuthority:false`) | Creación real desde el padre Pi |
| Ad. 07 | PRESENTE | `parallel-writer-readiness.ts:25-27,60-67`; `parallel-worktrees.ts:70-88,129,171` | Dos modelos reales en paralelo desde el flujo natural |

Riesgos abiertos de este bloque:
1. Reemplazo no uniforme en el diario: **corregido en el commit `102899e`** (`claimInterruptedForRetry` ya reintenta `EPERM/EACCES/EBUSY`).
2. `exclusive-file-lock.ts:21` caduca a 30 s; bajo contención extrema la escritura falla en vez de duplicar (correcto, pero un fallo tras `claim` deja el aviso en `attempted`).
3. `extensions/asen.ts:1157-1170`: si `sendMessage` funciona y `markEnqueued` falla, la fila queda `attempted` y el resultado no se reenvía.
4. `model-fallback-policy.ts:9-13`: `AUTH` y `QUOTA` provocan cambio de modelo antes de corregir credenciales.
5. `parallel-native-child-plans.ts:125-129`: el hijo se persiste con `writeSurfaces` antes de cualquier confirmación; sólo el despacho exige `ui.confirm`.

## Criterio de cierre global

`globalFull:true` sólo cuando las 30 filas tengan evidencia positiva adecuada a su criterio, exista un recorrido auténtico completo desde Pi, y haya revisión independiente, CI y Release Gate sobre el **mismo SHA final**. Sin aprobación humana no se fusiona en `main`.
