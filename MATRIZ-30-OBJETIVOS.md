# ASEN — Matriz de 30 objetivos (18 + 12)

**SHA evaluado:** `30836b90f931c679b5c6fc22bc42efd2f2da8691` · **Fecha:** 08/12/2026
**Estado global:** `globalFull:false`

**Actualización del objetivo 18 (host, sin modelos):** el carril convencional conserva Pi 1.2.0/1.6.0. El [carril de referencia de Pi 1.8.0](.github/workflows/pi-reference-1_8.yml) reúne sus 12 celdas (tres sistemas × cuatro modos) en un informe del mismo SHA y de la misma ejecución. Los resultados no se mezclan entre versiones. El informe prepara evidencia para auditoría; no acredita Writer autenticado, lanzamiento autónomo de hijos, ni modifica los estados de 16, 17 o la aceptación integral. Las notas históricas de validación del host más abajo corresponden a sus cortes originales.


## Cómo leer esta matriz

- **Implementación**: el flujo y sus salvaguardas existen en el árbol de la base. Heredado del corte canónico del 25/11 y **pendiente de revalidación de código** (tarea P-01 de `PENDIENTES.md`); no se declara aquí como verificado hoy.
- **Automatizado**: lo que cubren pruebas y CI. Hoy: typecheck correcto y suite local 425/426 correctas antes del arreglo del diario; CI del SHA exacto en verde (ver `RESULTADOS-PRUEBAS.md`).
- **Falta**: la evidencia que aún no existe. Una prueba omitida o simulada **no** cierra una fila.

Ninguna fila se eleva por una CI verde. Un ensayo real aislado acredita sólo lo ensayado.

## Evidencia incremental sobre la auditoría histórica

| Evidencia | Cubre | Límite |
|---|---|---|
| R18 | Decisión natural y pregunta acotada (01, 14) | No acredita escritura ni aceptación |
| R22 | Doble revisión: desacuerdo visible (11–13, adicional 10) | No acredita corrector, aprobación, ni independencia entre proveedores |
| R23 | Dos Writers aislados y simultáneos (05, adicional 07) | Mismo modelo; no prueba diversidad de proveedores |
| CI de `96a672b` | 24 celdas host sin modelos ejecutadas para Pi 1.2.0 y 1.6.0 | Falló la admisión agregada; no acredita matriz con modelos |

R4 (09), rendimiento/consumo (16), compatibilidad con modelos (18), E4 y la aceptación F (17, adicional 12) siguen pendientes. El estado global permanece `globalFull:false`. Ver R25 en [resultados](RESULTADOS-PRUEBAS.md).

## Resumen revalidado · 08/12/2026

Revalidación estática con evidencia `archivo:línea` sobre `30836b9` (anexos A–D). «Presente» significa que el contrato existe en el árbol, no que esté aceptado con proveedor real.

| Nº | Objetivo | Código | Brecha principal |
|---:|---|---|---|
| 01 | Decidir resolver o delegar | PRESENTE | Prueba de que la ruta `plan` no despacha tras reinicio |
| 02 | Dos modos | PRESENTE | Cambio de perfil en sesión Pi real |
| 03 | Investigar sólo si hace falta | PARCIAL | Presupuesto del padre es guía, no límite |
| 04 | Tareas y dependencias | PRESENTE | Depende de que el modelo declare unidades y rutas |
| 05 | Dos Writers simultáneos | PRESENTE | Dos techos distintos (2 vs 4) |
| 06 | Ampliación sin conceder permisos | PRESENTE | Consentimiento real de ampliación |
| 07 | Resultado una sola vez | PRESENTE | Recuperación padre-hijo real |
| 08 | Continuar tras fallo seguro | PRESENTE | Recorrido natural real |
| 09 | Cambiar de modelo al fallar | PRESENTE | 429/credenciales reales |
| 10 | Modelo principal del perfil | PRESENTE | Recibo real tras reanudación |
| 11 | Verificar según riesgo | PRESENTE | Riesgos 4 y 5 **no se infieren** |
| 12 | Revisión completa | PRESENTE | Recibo firmado real |
| 13 | Dos jueces y correcciones | PARCIAL | Ledger de dos rondas **no cableado**; jueces pueden compartir proveedor |
| 14 | Preguntar lo imprescindible | PARCIAL | «Pregunta única» es prompt, no invariante |
| 15 | Seguridad y control | PRESENTE | Waiver de entrega en YOLO contradice la ayuda |
| 16 | Medir tiempos, tokens, costes | PRESENTE, sin medición | Serie A/B real; nada produce la evidencia T16 |
| 17 | Recorrido completo real | PREPARADO | **E4/F no existen** |
| 18 | Compatibilidad de Pi | PARCIAL | Gate sólo acepta 1.2.0; base fija 1.6.0 |
| Ad. 01 | Modos | PRESENTE | — |
| Ad. 02 | Decisión automática | PRESENTE | Degradación si el clasificador falla |
| Ad. 03 | Independencia | PARCIAL | `Auto` usa el mismo modelo del padre |
| Ad. 04 | Explorer | PRESENTE | Turno real con contexto útil |
| Ad. 05 | Unidades ODD | PRESENTE | Ejecución extremo a extremo |
| Ad. 06 | Hijos automáticos | PRESENTE | Creación real desde Pi |
| Ad. 07 | Dos Writers | PRESENTE | Dos modelos reales en paralelo |
| Ad. 08 | Permisos | PRESENTE | Frescura del veredicto Auto |
| Ad. 09 | Continuidad | PRESENTE | Continuidad de lotes paralelos |
| Ad. 10 | Verificación | PRESENTE | Evidencia `review` exige Pi real |
| Ad. 11 | Contexto | PARCIAL | Medición de tokens y calidad en la misma tarea |
| Ad. 12 | Aceptación | PREPARADA | Ensayos reales sobre un único SHA |

**Lectura:** 22 filas con contrato presente, 6 parciales por causa concreta y 2 preparadas sin ejecución. El bloqueo dominante ya no es «falta código», es **evidencia real y coherencia de versión**.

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
| 12 | Aceptación | Preparada: matriz y puertas E1–E3; **E4/F no existen** | CI del SHA exacto | Ensayos reales y dictamen sobre un único SHA |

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

## Anexo C — Revalidación de código 11–15 y adicionales 08–10 (08/12/2026)

| Nº | Estado | Evidencia | Falta real |
|---:|---|---|---|
| 11 | PRESENTE | `src/flow/odd-routing.ts:10,139-146,208-222,318,330`; aplicación en el ejecutor `plan-risk-verifier-binding.ts:59-112`, `plan-dispatcher.ts:238-250,338-341,368-373` | Prueba del **dispatcher real** que demuestre el bloqueo; E3 hoy es unitaria sobre función pura |
| 12 | PRESENTE | `src/runtime/lifecycle/review-acceptance.ts:64-160`; `src/evidence/review-receipt.ts:53-80`; `ordinary-review-command.ts:357` | Requiere recibo firmado real; sin recibo se bloquea (no se simula) |
| 13 | PARCIAL | `src/review/judgment-day.ts:29-32,60`; `dual-rejudgment.ts:28-29`; `bounded-correction.ts:2,6-9`; `judgment-fix-odd-draft.ts:28-35` | `runDualReview`/`startDualRejudgment` **no tienen consumidor de producción**; la ruta viva declara `fixAgent:"not-launched"` | — **revalidado 08/12**: el invariante vivo es más estricto que el ledger (corrección única / candidato nuevo)
| 14 | PARCIAL | `src/runtime/lifecycle/natural-plan-tool.ts:43-45`; `plan-dispatcher.ts:406-408,439`; `plan-context.ts:37` | «Pregunta única» es instrucción de prompt, no invariante; no hay ruta respuesta→reanudar el plan guardado |
| 15 | PRESENTE | `plan-dispatcher.ts:211-234,327-341`; `git-isolated-environment.ts:28-40`; `extensions/asen.ts:294-310,810-814,2183-2198,2256-2259` | Falta prueba de que YOLO no puede saltarse la admisión del Writer |
| Ad. 08 | PRESENTE | `src/security/primary-tool-policy.ts:85-148`; `permission-mode-policy.ts:11-38` | Confirmar cómo se acredita la frescura del veredicto Auto |
| Ad. 09 | PRESENTE | `src/session/checkpoint.ts:10-35`; `src/runtime/task-replay.ts:16-23` | Continuidad de lotes paralelos sin evidencia propia |
| Ad. 10 | PRESENTE | `src/verify/verifier.ts:27-53,90-99`; `src/flow/risk.ts:19-23` | La evidencia `review` exige agente Pi real: no verificable sin proveedor |

Riesgos abiertos de este bloque:
1. Sólo se infieren los riesgos 1, 2, 3 y 6 (`odd-routing.ts:216-220`): concurrencia (4) y entrega/entorno (5) existen únicamente si el modelo los declara, y el Verifier exige además `writes.length>0`.
2. Dos jueces pueden compartir proveedor: sólo se exige identidad `provider/id` distinta y ≠ autor (`judgment-day.ts:29`, `pi-model-reviewer.ts:118`), sin diversidad de proveedor.
3. El límite durable de dos rondas no rige la ruta viva (ledger sólo usado en pruebas).
4. `routineWaiver` permite ignorar `delivery.blocked` en yolo/super-yolo (`primary-tool-policy.ts:143-146`), mientras la ayuda afirma que nunca se omite el preflight (`extensions/asen.ts:1452-1453`).
5. El binding del Verifier se reejecuta en los tres puntos de lanzamiento del Writer, no en el despacho del lector.

## Anexo D — Revalidación 16–18, adicionales 11–12, M5/M6, CTX-3/CTX-6 (08/12/2026)

### Objetivos

| Nº | Estado | Evidencia | Falta real |
|---:|---|---|---|
| 16 | PRESENTE en código, **medición ausente** | `src/runtime/agents/flow-metrics.ts:3,9-10,22-27,39,88-94` (`billingVerified:false`, `costUsd:null` sin coste válido, total `null` si falta un turno); `extensions/asen.ts:2901-2913` | Serie A/B real comparable en el mismo SHA; nada produce `ASEN_T16_EVIDENCE` (sólo lo consume `scripts/flow-closure-report.ts:32-33`) |
| 17 | PREPARADO, no aceptado | `src/runtime/agents/flow-closure-evidence.ts:113-164` (testigo E2E: 2 Writers, doble juez, pruebas conjuntas, aceptación humana); sin testigo → `blocked` | **E4/F no existen**: no hay `scripts/*e4*` ni workflow E4; faltan autorización y carriles re-pinneados |
| 18 | PARCIAL (sólo host, sin modelos) | `scripts/pi-support-matrix.mjs:58-59,73-90,80,99,229-230`; `ci.yml:454-492` (tres sistemas) | Modos que requieren modelos; **el gate de cierre sólo acepta 1.2.0** (`flow-closure-evidence.ts:10,85`) |
| Ad. 11 | PARCIAL | `src/runtime/ui/request-guidance.ts:79-94`; `host-status-projection.ts:55-65` (`getContextUsage` → `null` = unknown) | Medición de tokens y calidad en la misma tarea; prefijo padre-hijos |
| Ad. 12 | PREPARADA | `ci.yml:493-537` (exige `globalFull:false`, 12 celdas, `accepted:false`); `flow-closure-evidence.ts:74-78` | Ensayos reales y revisión independiente sobre un único SHA |

### Piezas M5, M6, CTX-3, CTX-6

| Pieza | Qué existe | Qué falta |
|---|---|---|
| M5 | P05 sintético 1 vs 2 Workers con `costConclusion:"unknown"`; comparador de series que devuelve `null` si falta un dato (`agent-flow-series-comparison.ts:87-97`) | Medición real de P05/CTX y atribución de proveedor/modelo por petición |
| M6 | 12 celdas con `candidate`=SHA y `artifactSha256`; recibos de ecosistema con digest | **No hay código de attestation** (`attestation&#124;sigstore&#124;oidc` en `src` = 0); el cierre sigue clavado a 1.2.0 |
| CTX-3 | Colapso por `normalized_hash` + `duplicate_count`, ventana de 15 min (`src/memory/sqlite-store.ts:13,44,235-241,507-508`) | Fuera de la ventana se crea fila nueva (por diseño); falta métrica de ahorro de contexto inyectado |
| CTX-6 | Variante `anterior`/`nueva` por `ASEN_CONTEXT_GUIDANCE_VARIANT`, por defecto conservadora (`extensions/asen.ts:140,202-204,2995`) | Auditor independiente y CI del SHA exacto; medición de ahorro real |

### Riesgos abiertos

1. **Gate de 18 clavado a 1.2.0** (`flow-closure-evidence.ts:10,85`) mientras la base fija 1.6.0: las celdas 1.6.0 nunca se auditan en el cierre.
2. Una celda PASS de la matriz exige `modelCalls===0`: acredita registro, salida y UI, **no** el modo operando con modelo.
3. Carriles reales pinneados a 1.2.0 sobre base 1.6.0.
4. El total de tokens de los jueces agrega dos modelos sin distinguir fuente (`native-integration-review.ts:309`), mitigado por `models[]` y la regla de `null`.
5. El job de cierre puede quedar verde sin ensayo: exige `accepted===false` en 16 y 17 (falla cuando `accepted!==false`) y el código fija `accepted:false` siempre (`ci.yml:530`, `flow-closure-evidence.ts:75-77`).

## Criterio de cierre global

`globalFull:true` sólo cuando las 30 filas tengan evidencia positiva adecuada a su criterio, exista un recorrido auténtico completo desde Pi, y haya revisión independiente, CI y Release Gate sobre el **mismo SHA final**. Sin aprobación humana no se fusiona en `main`.


## Tabla final de los 30 puntos · 08/12/2026 (post-CI verde `bf6e858`)

Estado: **P** = implementado con evidencia automatizada · **X** = parcial con causa concreta · **R** = preparado, sin ejecución real.
Evidencia detallada: anexos A–D.

| Nº | Punto | Estado | Evidencia principal | Falta |
|---:|---|---|---|---|
| 01 | Resolver o delegar | P | `odd-routing.ts:313-335`, `orchestrator.ts:122-157` | decisión natural en Pi real |
| 02 | Dos modos | P | `profiles.ts:4,26-32`, `primary-tool-policy.ts:112-121` | cambio de perfil real |
| 03 | Investigar si hace falta | X | `explorer-budget.ts:2-41`; presupuesto del padre es guía (`request-guidance.ts:114`) | límite duro del padre o aceptación |
| 04 | Tareas y dependencias | P | `odd-routing.ts:190-275`, `odd-unit-plan.ts:54-105` | recorrido natural |
| 05 | Dos Writers | P | `parallel-worktrees.ts:70-112`; `parallel-worktrees.test.ts` (2 solapados) | dos Pi reales |
| 06 | Ampliación sin permisos | P | `route-command.ts:59-79`, `pi-process-runner.ts:258-269` | consentimiento real |
| 07 | Resultado una sola vez | P | `agent-notification-journal.ts:116-195` | recuperación real |
| 08 | Continuar tras fallo | P | `authorized-write-recovery.ts:39-64` | recorrido real |
| 09 | Cambiar de modelo | P | `model-fallback-policy.ts:3-185` | 429/credenciales reales |
| 10 | Modelo del perfil | P | `profiles.ts:21-23`, `plan-dispatcher.ts:103-125` | recibo real |
| 11 | Verificar por riesgo | P | `plan-risk-verifier-binding.ts:59-112` + `e3-verificador-bloqueo-dispatcher.test.ts` | recorrido real |
| 12 | Revisión completa | P | `review-acceptance.ts:64-160`; recibo firmado `native-integration-tests.ts:36-64` | aceptación real |
| 13 | Dos jueces y correcciones | X | `judgment-day.ts:29-32`; invariante vivo más estricto (`bounded-correction`) | doble revisión real | — mismo fabricante permitido con modelos distintos (ADR-0004)
| 14 | Preguntar lo imprescindible | X | `natural-plan-tool.ts:43-45` (texto, no invariante) | prueba de comportamiento |
| 15 | Seguridad y control | P | `primary-tool-policy.ts:85-148`, `git-isolated-environment.ts:28-40` | consentimiento real |
| 16 | Medir tiempo/tokens/coste | P | `flow-metrics.ts` + `observedElapsedMs`; `costUsd:null` honesto | A/B real |
| 17 | Recorrido completo | R | `flow-closure-evidence.ts:113-175` (validadores E1–E3) | **E4/F no existen**: faltan los guiones de ensayo real y la auditoría independiente |
| 18 | Compatibilidad de Pi | X | `pi-support-matrix.mjs`; `selectPiMatrixVersion` elige 1.6.0 | matriz con modelos |
| Ad. 01 | Modos | P | `permission-mode-policy.ts:5-38` | — |
| Ad. 02 | Decisión automática | P | `primary-tool-policy.ts:95-126`, `auto-permission-reviewer.ts` | degradación en caliente |
| Ad. 03 | Independencia | X | `auto-permission-reviewer.ts:58` (mismo modelo) | diversidad de modelo |
| Ad. 04 | Explorer | P | `explorer-budget.ts`, `agent-runtime.ts:88-100` | turno real |
| Ad. 05 | Unidades ODD | P | `odd-unit-plan.ts:70,98`, `parallel-child-plan-claims.ts` | extremo a extremo |
| Ad. 06 | Hijos automáticos | P | `parallel-native-child-plans.ts:34,93,104` | creación real |
| Ad. 07 | Dos Writers | P | `parallel-writer-readiness.ts:25-67` | dos modelos reales |
| Ad. 08 | Permisos | P | `primary-tool-policy.ts:85-148` | consentimiento real |
| Ad. 09 | Continuidad | P | `checkpoint.ts:10-35`, `task-replay.ts:16-23` | fallo real |
| Ad. 10 | Verificación | P | `verifier.ts:27-53`; obligatoriedad en despacho (probada) | consumidores Pi reales |
| Ad. 11 | Contexto | X | `request-guidance.ts:79-108`, `host-status-projection.ts:55-65` | medición de tokens |
| Ad. 12 | Aceptación | R | `ci.yml:493-537`, `flow-closure-evidence.ts` | ensayos + auditoría |

**Resumen:** 22 implementados con evidencia automatizada · 6 parciales por causa nombrada · 2 preparados sin ejecución. `globalFull:false`.


