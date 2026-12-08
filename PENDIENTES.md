# ASEN — Pendientes

**Actualizado:** 08/12/2026 · Ordenado por dependencia real. Cada ítem indica la evidencia que lo cierra.

## Bloque A — Base y estabilidad (en curso)

| ID | Pendiente | Cierre |
|---|---|---|
| A1 | Suite completa tras la corrección del diario | `npm test` verde en `development/asen-local` |
| A2 | `npm run check` (paridad, skills, memoria, frontera upstream) | siete auditorías correctas |
| A3 | `node-pty`: permitir scripts de instalación o documentar la degradación | **Verificado 08/12: `node-pty` y `esbuild` cargan correctamente**; el aviso de `allowScripts` no bloquea su uso. Queda declararlo en el registro |
| A4 | Revalidar M1 y M2 sobre el SHA actual | objetivos 01–03 y adicionales 01/02 con evidencia de código y prueba (Anexo A de la matriz) |

## Bloque A-bis — Hallazgos de la revalidación 01–05

| ID | Pendiente | Cierre |
|---|---|---|
| A5 | `Auto` revisa con el **mismo modelo** del padre (`src/security/auto-permission-reviewer.ts:58`) | declarar la independencia como estructural (sin herramientas, llamada separada) o exigir segundo modelo con contrato |
| A6 | El presupuesto del Explorer en el padre es guía, no límite (`src/runtime/ui/request-guidance.ts:114`) | decidir y documentar si debe bloquearse la lectura propia número 4 |
| A7 | Dos techos de concurrencia: 2 raíces en la partición automática vs 4 unidades manuales | unificar criterio o justificar la diferencia |
| A8 | La partición depende de que el modelo declare `taskUnits` y `writePaths` | prueba de recuperación cuando el modelo omite rutas en un caso divisible |

## Bloque A-ter — Hallazgos de la revalidación 06–15

| ID | Pendiente | Cierre |
|---|---|---|
| A9 | Sólo se infieren los riesgos 1/2/3/6 | **ANÁLISIS 08/12**: inferir 4 desde `taskUnits` es falso positivo casi universal; inferir 5 desde `external_write` sí es fiable **pero** `namedRisks>0` desactiva la partición (`canMaterializeOddPartition`) y fuerza Verifier. Decisión del propietario: aceptar ese coste o añadir `OddRiskOperation` nuevo (`concurrent_shared_state`) |
| A10 | Dos jueces pueden compartir proveedor | **ANÁLISIS 08/12**: la independencia estructural ya es real (dos llamadas sin herramientas, identidad distinta). Propuesta: exponer `providerDiverse` y exigir proveedores distintos **sólo** en `dual_explicit` con riesgo 2; exigirlo siempre inutiliza Judgment Day con un solo proveedor |
| A11 | El límite durable de dos rondas no está cableado a la ruta viva | **CERRADO COMO DOCUMENTACIÓN 08/12**: el invariante real es **más estricto**. Un solo revisor: una corrección acotada y de un solo uso (`bounded-correction` + `reserveCorrectionSlot`). Doble revisión: tras un fallo exige **nuevo plan ODD/candidato**, no rejuicio sobre el mismo árbol (`judgment-day.ts:60`, `odd-agent-review-flow.ts:114-165`). El ledger `dual-rejudgment` queda como API experimental no cableada |
| A12 | `routineWaiver` vs ayuda | **CERRADO 08/12: falso positivo.** La ayuda (asen.ts:1452) admite la excepción YOLO («when the host guard admits it») y el código la implementa en `primary-tool-policy.ts:140-146`. No hay contradicción; no se cambia comportamiento |
| A13 | «Pregunta única» del Clarifier es texto de prompt, no invariante (`natural-plan-tool.ts:43-45`) | prueba de comportamiento o aceptación explícita como guía |

| A15 | `requiresIndependentVerification` se produce y **nadie lo consume** (`review-lens-selection.ts:17`; sólo lo usa su propia prueba) | **DECISIÓN PENDIENTE**: en el flujo `/asen-review` de severidad alta debería exigir un Verifier separado. El despacho ODD ya lo exige (`plan-risk-verifier-binding`, probado con `e3-verificador-bloqueo-dispatcher.test.ts`); falta el equivalente en la revisión ordinaria |

## Bloque B — M3/M4 (completar)

| ID | Pendiente | Cierre |
|---|---|---|
| B1 | G05/P06: contrato versionado v2 con linaje, dictámenes por hallazgo y límite durable de dos rondas | contrato + pruebas sintéticas; v1 intacta |
| B2 | G05: almacenamiento y cableado autenticados del contrato v2 | flujo E3 consume v2 sin proveedor |
| B3 | G06: vista de archivos ya rastreados sensibles en el Verifier | prueba negativa de fuga |
| B4 | G04/P01: independencia real más allá del descriptor solicitado | identidad física del proveedor o limitación explícita aceptada |
| B5 | M4: el lector de anexos no liga la ruta preparada al descriptor abierto | **CERRADO 08/12**: `readBoundedCheckpointText` liga identidad del descriptor; prueba de sustitución (rename con misma clave y otra fase) pasa de RED a GREEN. 11/11 con las pruebas de checkpoint |
| B6 | M3: fronteras restantes de P04 (reinicio en cada límite del diario) | matriz de reinicios con conciliación por ID exacto |

## Bloque C — P04 y G02–G07 (estado real)

| ID | Pendiente | Cierre |
|---|---|---|
| C1 | P04: ensayo de recuperación con dos Writers reales (autorización pendiente) | recibo con dos procesos y cero repeticiones |
| C2 | G02: presión activa de contexto sobre la base actual | prueba sin inferencia y sin compactación espuria |
| C3 | G03: recuperación del diario bajo bloqueo transaccional | pruebas de reinicio y rechazo de duplicado |
| C4 | G07: `/asen-stats --by-day` y `--by-model` sobre la base actual | diferencial de invocaciones previas sin cambios |
| C5 | G05/P06: rechazo de rejuicio sin linaje verificable | prueba negativa |

## Bloque D — Contexto (CTX)

| ID | Pendiente | Cierre |
|---|---|---|
| D1 | CTX-3: deduplicación de memoria del proyecto | prueba de repetición exacta + métrica de contexto |
| D2 | CTX-6: selector reversible de la guía de contexto | reversión verificada sin pérdida de contexto |
| D3 | CTX-2 modular: medición de tokens en padre e hijos | medición real o declaración de imposibilidad |

## Bloque E — Objetivos 16, 17, 18

| ID | Pendiente | Cierre |
|---|---|---|
| E1 | 16: medición A/B comparable (tiempo, tokens, calidad, coste) | serie con mismo SHA y condiciones; coste desconocido declarado como `unknown` |
| E2 | 17/E4: ensayos reales y comparación controlada (plan §E4: 3 repeticiones, coste real o `unknown`) | **BLOQUEADO POR AUTORIZACIÓN**: requiere proveedores reales y presupuesto. El comparador A/B existe (`agent-flow-ab-comparison.ts`); no hay script de E4 |
| E3 | 17/F: auditoría independiente final (plan §F) | **BLOQUEADO**: exige auditor externo y 0 hallazgos graves sobre un SHA final, además de CI completo en tres sistemas |
| E4 | 18: matriz tres sistemas × cuatro modos sobre el SHA actual | recibos por celda o celdas marcadas como no ejecutadas |
| E5 | Gate de cierre de 18 clavado a Pi **1.2.0** | **CERRADO 08/12**: la matriz exige una única versión soportada (1.2.0 o 1.6.0) y mezclar versiones bloquea. `flow-closure-evidence.test.ts` 8/8 |
| E6 | El job de cierre puede quedar verde sin ensayo | **CERRADO 08/12: falso positivo parcial.** Exige 12 celdas Pi reales y `point18.status=evidence-ready...`; que 16/17 estén bloqueados es el diseño correcto sin proveedor |
| E7 | M6 sin código de attestation (`attestation|sigstore|oidc` en `src` = 0) | implementar o declarar la procedencia como no criptográfica |
| E8 | CTX-3 deduplica sólo dentro de 15 min y no mide ahorro de contexto inyectado | métrica de ahorro o aceptación explícita del límite |
| E9 | CTX-6 tiene selector reversible pero sin auditor independiente ni medición | auditoría y CI del SHA exacto |

## Bloque F — Pruebas reales locales en Windows

| ID | Pendiente | Cierre |
|---|---|---|
| F1 | Arranque real de Pi con la extensión ASEN | sesión iniciada, sin proveedor si es posible |
| F2 | Comunicación padre ↔ hijos por RPC | petición y respuesta correlacionadas |
| F3 | Recuperación tras cierre inesperado | sesión reanudada sin duplicar escrituras |
| F4 | Permisos y confirmaciones | consentimiento exacto y rechazo de ampliación |
| F5 | Limpieza de procesos y archivos bloqueados | sin huérfanos tras matar el proceso raíz |
| F6 | Instalación, actualización y desinstalación | ciclo completo desde el paquete |

## Decisiones que requieren al propietario

No las tomo por mi cuenta porque cambian comportamiento, seguridad o consumo facturable:

| ID | Decisión | Por qué no es automática |
|---|---|---|
| D-A9 | Inferir también los riesgos 4 (concurrencia) y 5 (entrega/entorno) | Endurece la política: podría exigir Verifier en trabajos hoy aceptados |
| D-A10 | Exigir proveedores distintos a los dos jueces | Cambia el coste y la disponibilidad de la revisión doble |
| D-A11 | Cablear el ledger durable de dos rondas a la ruta viva | Cambia el flujo real de corrección y rejuicio |
| D-A12 | Quitar el `routineWaiver` de YOLO o corregir la ayuda | Afecta a la garantía de entrega documentada |
| D-B4 | Declarar la independencia como «estructural» o exigir modelo físico distinto | Afecta a la credibilidad del objetivo 13 |
| D-C1/E3 | Ensayos con modelos reales | Consumo facturable y consentimiento |
| D-G1 | Publicar rama y abrir PR | Publicación remota |

## Bloque G — Publicación (requiere autorización)

| ID | Pendiente | Cierre |
|---|---|---|
| G1 | Publicar `development/asen-local` y abrir PR | autorización del propietario |
| G2 | Revisión independiente del SHA final | informe con hallazgos resueltos |
| G3 | Dictamen final de la matriz 30 | `globalFull:true` sólo con evidencia completa |

## Bloque H — Campos y banderas sin consumidor (auditoría 08/12)

| Campo | Dónde nace | Veredicto | Decisión |
|---|---|---|---|
| `requiresIndependentVerification` | `review-lens-selection.ts:17` | Consumido ahora por el informe (`ordinary-review-command`) | **CERRADO**: la obligatoriedad real se aplica en el despacho por riesgo nombrado (probado) |
| `requiresFreshOddPlan` | `odd-agent-review-flow.ts:160` | **FALSO POSITIVO**: el diario ya persiste y valida `requiredAction:"new-odd-plan"`, que es el mismo requisito; `requiresFreshWriterConsent` también se valida | **CERRADO sin cambio** |
| `independentVerifier`/`writerSelfVerification`/`structuralReadbackOnly` (política) | `review-assessment-policy.ts:72-74` | Sólo diagnóstico (viaja en `verificationAdvice`) | **DOCUMENTAR** como salida informativa |
| `requiresTodo`/`requiresResume`/`requiresFullMemoryMirror`/`artifactPolicy` | `odd-execution-contract.ts:9` | No gobiernan `odd-task-tracking` (usa `readOnly`+`substantial`) | **ABIERTO**: consumir o eliminar; hoy es promesa sin control |
| `changeNature` | `lifecycle/applicability.ts:125` | No influye en `outcome` | **ABIERTO**: una clasificación de seguridad que no decide nada es engañosa |
| `requiresUserInstruction` | `judgment-fix-odd-draft.ts:29` | Nadie lo lee | **CANDIDATO A ELIMINAR** (requiere tocar tipo y pruebas) |
| `filesTouched`/`nonTrivialWrites` | `odd-routing.ts:226-227` | Nadie lo lee; se recalculan | **CANDIDATO A ELIMINAR** |
| `ReviewPlan.status` | `review-risk.ts:19` | Constante sin lector | **CANDIDATO A ELIMINAR** |
| `isTreeAlreadyVerified`/`isTreeVerifiedLegacy` | `receipt-verifier.ts:95,142` | Sin consumidor | **DOCUMENTAR**; el legacy no es seguro |
| `RuntimeRoutingMetadata.actual` | `profiles.ts:34` | Contrato de salida con valor fijo | **NO ES DEFECTO** |

Regla: no se elimina ni se cablea ningún campo sin decidir antes su contrato; eliminar puede romper consumidores externos (scripts y JSON publicados).


