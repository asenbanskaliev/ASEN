# M6 — Matriz de aceptación de alcance y evidencias

Corte: 2026-12-01. Candidato admitido PR #163: `3efb0e649c5e292380bd8d0bd7094f678d3d9f07`. Plan canónico: [matriz 18+12](https://github.com/asenbanskaliev/ASEN/blob/a1c6bb318388771a7c3298205535b4801a1d2c8a/odd/tasks/flujo-agentes-18-objetivos-12-puntos-aceptacion-20261123.md). Este documento actualiza estados, no sustituye criterios ni crea nuevos requisitos.

**globalFull:false**. CI correcta no prueba por sí sola el comportamiento real. Los ensayos históricos solo acreditan su alcance observado; no se repiten ni se atribuyen al SHA actual. Los nombres de pruebas de la tabla son puntos de trazabilidad a verificar por fila, no una afirmación de ejecución individual cuando no se ha leído su registro. S12 excluido por decisión del propietario; dependencias desactivadas. No modificar main, no autorizar nuevos proveedores.

## 18 objetivos

| Nº | Criterio | Estado | Evidencia actual | Cierre pendiente |
|---:|---|---|---|---|
| 01 | Decidir resolver o delegar | PARCIAL | megatanda-a-routing.test.ts; CI-A | Observar decisión Pi real en solicitudes simples, ambiguas y críticas; no asumir autonomía por guía. |
| 02 | Modo normal y delegación completa | PARCIAL | CTX-2 admitido; runtime-profiles.test.ts; profile-selection.test.ts; CI-A | Confirmar cambio de perfil y prohibición efectiva de escritura del padre. |
| 03 | Investigar solo si hace falta | PARCIAL | megatanda-a-explorer-runtime.test.ts; CI-A | Explorer único, presupuesto 3 consultas/40 KiB y resultado útil con host real. |
| 04 | Separar tareas y dependencias | ENSAYO_ACOTADO | E2A; native-partition-flow.test.ts | Petición natural que genera 2 raíces independientes y sucesora real; no solo fixture. |
| 05 | Dos Writers simultáneos | ENSAYO_REAL_ACOTADO | E2A; P04-R; P04-N | Incorporar P04 final; acreditar continuidad del recorrido completo, sin repetir ensayos históricos. |
| 06 | Ampliar ámbito sin conceder permisos | PARCIAL | e1b-worker-authorization-units.test.ts; CI-A; P04-N | Rechazo de ámbito cambiado y autorización nueva exacta en recorrido integrado. |
| 07 | Entrega única de resultados | ENSAYO_ACOTADO | E2A; P04-R; megatanda-b-terminal-pi.test.ts | Padre ocupado, recepción duradera y recuperación sin duplicación en candidato final. |
| 08 | Continuar después de fallo seguro | ENSAYO_REAL_ACOTADO | P04-R; G03 admitido; P04-N | Completar P04 final; continuar unidades seguras sin repetir escrituras inciertas. |
| 09 | Alternativa cuando falla modelo | ENSAYO_REAL_SUPERADO_EN_ALCANCE | M2-09: 429 local, alternativa real, 1 petición, 87 tokens | Conservar evidencia histórica; comprobar regresiones sin repetir consumo. |
| 10 | Modelo principal del perfil | ENSAYO_REAL_SUPERADO_EN_ALCANCE | M2-10: Explorer recuperado y modelo principal | Reapertura de registro no equivale a reinicio nativo completo; conservar límite. |
| 11 | Verificar según riesgo | ENSAYO_ACOTADO | E3; e3-verificacion-proporcional-runtime.test.ts; M4 | Trazar decisión de riesgo a Verifier efectivo en recorrido integrado. |
| 12 | Revisión completa | ENSAYO_REAL_ACOTADO | E3; review-acceptance-receipt.test.ts; M4 | Candidato congelado, recepción, resultado y decisión de aceptación separada. |
| 13 | Dos jueces y correcciones limitadas | ENSAYO_REAL_ACOTADO | E3: fixture separada con dos jueces y Fix; M4 | Recorrido E2A→E3 único; mantener máximo dos rondas y autorización exacta. |
| 14 | Preguntar lo imprescindible | PARCIAL | ask-user-rpc.test.ts; CI-A | Prueba funcional de pregunta única, respuesta/cancelación y reanudación. |
| 15 | Seguridad y control de cambios | VALIDACION_TECNICA_SHA_ACTUAL | CI-A; GATE-A; arquitectura; revisión sin hilos abiertos | Auditar SHA final y exclusión S12; no equiparar pruebas con consentimiento humano. |
| 16 | Medir velocidad, consumo, calidad y coste | PENDIENTE_MEDICION | CTX5-O; agent-flow-ab-comparison.ts | Comparación completa pareada y verificable; CTX-5 mide bytes, no tokens ni coste. |
| 17 | Recorrido completo con modelos reales | PENDIENTE_INTEGRAL | E2A, E3 y P04-R separados | Vincular petición, planificación, hijos, revisión, entrega y aceptación en una ejecución auténtica; autorización específica si requiere proveedor. |
| 18 | Compatibilidad Pi | 24_DE_24_SHA_ACTUAL | PI-A: Pi 1.2.0 y 1.6.0; Windows/Linux/macOS; TUI/RPC/JSON/print | Revalidar con SHA final; la matriz no mide modelos ni equivalencia funcional global. |

## 12 puntos adicionales

| Nº | Criterio | Estado | Evidencia actual | Cierre pendiente |
|---:|---|---|---|---|
| 01 | Modos | PARCIAL | Objetivo 02; CTX-2; PI-A | Cambio de perfil y restricciones en ejecución. |
| 02 | Decisión automática | PARCIAL | Objetivo 01; ruta ODD | Decisión natural sin agentes innecesarios. |
| 03 | Independencia | ENSAYO_ACOTADO | Objetivos 04–05; E2A | Independencia inferida correctamente y dependencia respetada. |
| 04 | Explorer | PARCIAL | Objetivo 03 | Arranque único y utilidad real dentro de presupuesto. |
| 05 | Unidades ODD | ENSAYO_ACOTADO | Objetivo 04; E2A | Plan natural, reclamación única y sucesora. |
| 06 | Hijos automáticos | ENSAYO_ACOTADO | E2A; P04-N | Consolidar P04; respetar capacidad y no heredar permisos. |
| 07 | Dos Writers | ENSAYO_REAL_ACOTADO | E2A; P04-R | Integración y aceptación final de la evidencia de solape. |
| 08 | Permisos | PARCIAL | Objetivo 06; P04-N | Autorización exacta y rechazo de expansión; no afirmar consentimiento humano. |
| 09 | Continuidad | ENSAYO_REAL_ACOTADO | Objetivos 07–08; P04-R/P04-N | P04 final y continuación segura de unidades independientes. |
| 10 | Verificación | ENSAYO_REAL_ACOTADO | Objetivos 11–13; E3; M4 | Auditar circuito completo de riesgo, jueces y Fix. |
| 11 | Contexto | PARCIAL | CTX-2 admitido; CTX5-O | Medición real comparable, CTX-3 solo si duplicado demostrado, CTX-4 opcional y CTX-6 reversible. |
| 12 | Aceptación | PENDIENTE_INTEGRAL | Objetivos 15–18 | Un SHA final, revisión independiente y treinta filas con evidencia adecuada al alcance acordado. |

## Referencias comprobadas

- **CI-A**: [CI 46735935809](https://github.com/asenbanskaliev/ASEN/actions/runs/46735935809), SHA candidato actual. Ocho fragmentos de pruebas en tres sistemas, controles integrados sin modelos, cobertura de matriz y auditoría 17/16 correctos; trabajos especializados con proveedores omitidos, no superados.
- **GATE-A**: [Release Gate 46735935466](https://github.com/asenbanskaliev/ASEN/actions/runs/46735935466) correcto y arquitectura 46735935419 correcta. CodeRabbit completado sin hilos abiertos en #163; no elimina límites históricos.
- **PI-A**: registros individuales de [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46735935809/job/142959681078), [Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/46735935809/job/142959681193) y [macOS](https://github.com/asenbanskaliev/ASEN/actions/runs/46735935809/job/142959681248). Verificados 24 PASS: 3 sistemas × 2 versiones (1.2.0 y 1.6.0) × 4 modos (TUI, RPC, JSON, print). Cada sistema presenta asimismo 60 pruebas de su banco, cero omitidas. Sin proveedor.
- **E2A**: [45467138376](https://github.com/asenbanskaliev/ASEN/actions/runs/45467138376), SHA 7354dded1545e4a95e404f51ec16aaaf56a23177, ejecución real correcta; alcance según matriz canónica, dos sesiones nativas y Writers solapados, dependencia bloqueada.
- **E3**: [45491178357](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357), SHA 0fa0231e67f9c50dee07a17823f6ea98fd7dd53c, ejecución real correcta; alcance según matriz canónica, jueces y Fix en fixture separada.
- **P04-R**: [46410549020](https://github.com/asenbanskaliev/ASEN/actions/runs/46410549020), SHA 731dd8eb0eea98333d6bf25a808022888c9055a0, ejecución real correcta; artefacto 15375343254, evidencia de recuperación acotada. Autorización consumida, no repetir.
- **M2-09**: [46076256326](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326), SHA 6a75f8ef24bfaab941f25e8e749d7a57512aac83, ejecución correcta; alcance según registro M2, artefacto 15235360531.
- **M2-10**: [46068886778](https://github.com/asenbanskaliev/ASEN/actions/runs/46068886778), SHA e112bd2af5411cfb5148f789eef7b46b80276d68, ejecución correcta; alcance según registro M2, artefacto 15232331393.
- **P04-N**: #169 anterior SHA 968fac43d704a1bd98c198a3db69042d4a507f73: CI 46742478803, Gate 46742478872 y cuatro pruebas específicas 46742456309/46742456300/46742456261/46742456350 correctas. Nuevo SHA 14c38c544df0a5d191bacacbae1c11564615ff96: refuerzo de semillas, revisión 7325830280 y pruebas exactas pendientes. No extrapolar PASS anterior.
- **M4**: #171 incorporada, advertencia histórica v1 incompatible o dañado bloquea continuación. No certificar migración ni S12.
- **CTX5-O**: #175 SHA 39cbe3178b03be975374cfb1f18c07397c47f503: Gate 46742717663 y CodeRabbit correctos sin hilos abiertos, CI 46742717900 en curso al corte. Comparativa sintética de bytes UTF-8; no es ensayo de versiones completas, tokens, costes ni velocidad real. G07 conserva advertencia de metadatos de FS lentos.

## Secuencia de admisión

A y D mantienen ramas independientes. B/C auditan las filas pendientes de lectura y revisión/Fix, sin duplicar implementación. E integra únicamente SHA exactos con CI, Gate y revisión independiente, y vuelve a comprobar la matriz del receptor. CTX-3 solo si duplicación medida; CTX-4 no obligatorio. Si el alcance de aceptación exige una prueba de proveedor todavía no acreditada, señalar la autorización específica pendiente antes de ejecutarla; no sustituir con evidencia sintética ni activar capacidades excluidas. Revisión final sobre el SHA acumulativo antes de cualquier decisión de cierre.

## Actualización: CTX-5 admitido y pruebas de recuperación

- Candidato actual #163: `39cbe3178b03be975374cfb1f18c07397c47f503`. [CI exacta 46742717900](https://github.com/asenbanskaliev/ASEN/actions/runs/46742717900), Gate 46742717663 y CodeRabbit superados. Compatibilidad nuevamente 24/24, registros [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46742717900/job/142983942901), [Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/46742717900/job/142983942545), [macOS](https://github.com/asenbanskaliev/ASEN/actions/runs/46742717900/job/142983941644).
- Evidencia offline por fila: [suite Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46742717900/job/142983941824), pruebas 247 (CTX-5), 267 (elecciones RPC sin modelo), 743 (Pi nativo veto escritura padre), 2175–2177 (modo y captura), 2546–2548 y 2587 (independencia y reservas), 2943–2944 (contexto sin autoridad y aislado). No equivalen a decisiones autónomas con proveedor real.
- P04 SHA `0ce4594e0d2cf2ed200686253840419befc50362`: [registro del diálogo](https://github.com/asenbanskaliev/ASEN/actions/runs/46748720943/job/143005604645) acredita notificación visible sin diálogo, selector visible sin consentimiento, recuperación sintética y enlazada sin replay. Cuatro pruebas específicas correctas; falta CI/Gate y revisión exacta completa. No repetir el ensayo real anterior.
- [CTX-3 #176](https://github.com/asenbanskaliev/ASEN/pull/176) SHA `43a87f3ce0b276a81f564837e6577d12464c203c`: cambio aislado de deduplicación de memoria y pruebas SQLite. Pendiente de validación; no atribuir ahorro real de tokens ni de coste.

Estado global permanece `globalFull:false`. S12 excluido. No modificar main.

## Actualización 02/12/2026 — tres cortes independientes

- **CTX-3 #176:** SHA `43a87f3ce0b276a81f564837e6577d12464c203c`, [CI 46749945746](https://github.com/asenbanskaliev/ASEN/actions/runs/46749945746) y Gate 46749945787 correctos; [log Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46749945746/job/143009944576), pruebas 2862–2863. Revisión independiente neutral por límite de cuota, no admitida. No inferir ahorro de tokens ni coste.
- **RPC #177:** dos CI del candidato receptor y P04, 46748239205 y 46748739071, fallaron por timeout get_commands Linux de 15 s, con cobertura dependiente fallida. [Corrección `7ea554ea6187eb8d3261c972bada107dcc2eefbd`](https://github.com/asenbanskaliev/ASEN/pull/177): aislar runtimes no necesarios del banco, separar plazo de arranque (60 s) e interacción (15 s), limpieza finita, sin repetir llamadas; CI/revisión pendientes. Causa exacta del retraso todavía no demostrada.
- **P04 #169:** cuatro pruebas específicas superadas en `0ce4594`; nuevo SHA `055e0004ec678192b687017f083b492805fc3b3d` añade verificación de los tres selectores, transferencia del handle exacto de Pi y código de salida propio, control negativo de salida autónoma. Requiere CI, pruebas Windows específicas y revisión independiente exactas. No repetir ensayos reales.
- **Candidato #163** permanece `39cbe3178b03be975374cfb1f18c07397c47f503`; sus 24 pruebas de compatibilidad están acreditadas por CI anterior correcta, pero el rerun posterior de CI general falló por RPC. No declarar verde global mientras exista esta incidencia.

`globalFull:false`. S12 excluido. Integración única de los tres cortes solo después de superar controles; no modificar main ni consumir proveedor.

## Actualización 02/12/2026 — auditoría paralela y diagnóstico P04

- **RPC #177:** `7ea554ea6187eb8d3261c972bada107dcc2eefbd`, [CI 46811350891](https://github.com/asenbanskaliev/ASEN/actions/runs/46811350891), [Gate 46811351001](https://github.com/asenbanskaliev/ASEN/actions/runs/46811351001), [prueba 267 Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46811350891/job/143222085906), 8552 ms. Revisión independiente solicitada tras cambio de evidencia [7336460251](https://github.com/asenbanskaliev/ASEN/pull/177#issuecomment-7336460251); iniciada, no equivale a aprobación.
- **CTX-3 #176:** las pruebas 2862 y 2863 del [registro Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46749945746/job/143009944576) confirman eliminación de repetición exacta y conservación de contenido adicional/títulos iguales; revisión limitada por cuota, sin admisión ni estimación de tokens/coste.
- **P04 #169:** [`055e0004`, control sin consentimiento](https://github.com/asenbanskaliev/ASEN/actions/runs/46811254933/job/143221754941) acredita notificación sin diálogo, selector pendiente sin respuesta, salida autónoma rechazada y reaperturas sin replay. No obstante, [ensayo de tres diálogos Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/46811254826/job/143221754316) falla por timeout tras segundo consentimiento: 1 lote preparado, 2 sesiones, sin claim del supervisor ni agentes activos. No se sabe todavía si el tercer selector no se abrió o no se reconoció al renderizar. No relajar consentimiento ni repetir pruebas reales.
- **P04 corrección de diagnóstico:** [`5a8a6af`](https://github.com/asenbanskaliev/ASEN/commit/5a8a6af47c2e3d51719747b62a5b880e2f8000c4) añade `notification-visible` al filtrado de hitos y regresiones positivas/negativas. CI rápida 46820527791, arquitectura 46820527857, recuperación sin proveedor 46820517089 y Writer retirado 46820517088 correctos; [CI 46820527769](https://github.com/asenbanskaliev/ASEN/actions/runs/46820527769), Gate 46820527730 y bancos Windows 46820517080/46820517081 en ejecución. Tres hilos abiertos hasta comprobar la evidencia del SHA nuevo.
- **Consolidación:** PR #163 sigue en `39cbe3178b03be975374cfb1f18c07397c47f503`; el último CI general falló por RPC. Los tres cortes tienen superficies distintas; P04 diverge de la base actual y exige comparación de integración. No fusionar hasta admisión exacta. La matriz conserva los límites de los ensayos históricos y `globalFull:false`.

## Actualización 02/12/2026 — RPC revisado y corrección P04 ampliada

- **RPC #177**: [revisión independiente](https://github.com/asenbanskaliev/ASEN/pull/177#issuecomment-7335119293) cubre el SHA `7ea554ea6187eb8d3261c972bada107dcc2eefbd` exacto, sin observaciones ni hilos abiertos. CI/Gate correctos. Admisión técnica del corte individual; falta integración acumulativa.
- **P04 #169**: [control Windows 46820517081](https://github.com/asenbanskaliev/ASEN/actions/runs/46820517081/job/143252778944) confirma selector pendiente sin consentimiento, notificación sin selector, salida autónoma rechazada y reaperturas sin replay. [Ensayo aprobado 46820517080](https://github.com/asenbanskaliev/ASEN/actions/runs/46820517080/job/143252778843) vuelve a fallar tras segundo diálogo; regresión de diagnóstico correcta. Tres hilos anteriores respondidos con evidencia y resueltos, sin declarar aprobación del nuevo SHA.
- **Correcciones P04**: [`0bef399f`](https://github.com/asenbanskaliev/ASEN/commit/0bef399f65213ff4be957adf393f8263fc1d5f57) amplía únicamente la ConPTY del ensayo aprobado a 160×100 y distingue tercer confirm pendiente sin responderlo. Hipótesis de recorte/representación diferencial, no causa confirmada. [Linux 46822725801](https://github.com/asenbanskaliev/ASEN/actions/runs/46822725801/job/143260175676) falló al desaparecer /proc durante la lectura (ESRCH); [`46196614`](https://github.com/asenbanskaliev/ASEN/commit/4619661434ca32c8d7dde1573522f3624874603d) maneja solo desaparición ENOENT/ESRCH y añade regresiones para estados vivos, zombi y errores no equivalentes. No cambia el guard productivo. [CI 46823063014](https://github.com/asenbanskaliev/ASEN/actions/runs/46823063014) y bancos 46823055639/46823055607/46823055590 pendientes en el corte.
- **CTX-6**: inspección estática del candidato `39cbe317`: `scripts/asen-d-ctx5-offline.ts` prueba 24 pares y vuelta a la composición conservadora; `extensions/asen.ts:1486–1497` aplica la composición condicionada por evidencia de plan, pero no ofrece selector operativo anterior/nueva exigido por sección 7 del plan CTX. Brecha de activación/reversión a resolver bajo propiedad E, después de G5/G6 según alcance. CTX-3 no altera esquema ni persistencia en su diff, pero espera revisión y no acredita reducción de tokens/coste. No declarar CTX-6 completo por comparativa de bytes.

`globalFull:false`. No integración todavía, no main ni proveedor.

## Actualización 02/12/2026 — P04 4/4, reversión CTX-6 y auditoría M6

- **P04 #169, `4619661434ca32c8d7dde1573522f3624874603d`**: los cuatro bancos específicos del SHA exacto terminaron correctamente: [tres confirmaciones y recuperación Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/46823055590/job/143261266306), [diálogo sin consentimiento](https://github.com/asenbanskaliev/ASEN/actions/runs/46823055639/job/143261266056), [recuperación Linux sin proveedor](https://github.com/asenbanskaliev/ASEN/actions/runs/46823055607/job/143261265831) y [retiro Writer histórico](https://github.com/asenbanskaliev/ASEN/actions/runs/46823055650). Windows acredita tres confirmaciones por teclado de prueba, dos agentes fixture activos y dos reaperturas sin replay, sin perder cambios; `actualWriter=false`, `humanConsent=false`, `providerCalls=0`. Linux: 5 pruebas de guard y recibo `PASS_SIMULATED_TWO_PROCESS_RECOVERY_ONLY`. Gate 46823063058, arquitectura y rápida correctos; CI 46823063014 en curso y revisión independiente de SHA nuevo pendiente. No repetir ensayo real ni declarar cierre integral.
- **CTX-6 [#178](https://github.com/asenbanskaliev/ASEN/pull/178)**: `dbb40dd75cf2086688bbac8ecc15044823ef2faf`, selector de guía conservadora por defecto, variante nueva por `ASEN_CONTEXT_GUIDANCE_VARIANT=nueva` al activar host o dependencia explícita de pruebas. No cambia permiso, herramientas, memoria ni diario. Prueba de cableado con plan ausente/presente, valor inválido y vuelta a anterior sin alterar filas. CI rápida 46824665128, arquitectura 46824665107 y Pi 1.2 46824665094 correctos; CI 46824665163, Gate 46824665105 y revisión independientes pendientes. No acredita G5 A/B real ni G6 final.
- **Objetivos 11–13 y 15:** inspección de `tests/asen-c-checkpoint-recovery.test.ts`, `tests/dual-rejudgment-two-rounds-negative.test.ts`, `src/runtime/lifecycle/native-integration-review.ts`, `src/runtime/lifecycle/review-acceptance.ts` sobre `39cbe317`. [Log Linux 46742717900](https://github.com/asenbanskaliev/ASEN/actions/runs/46742717900/job/142983941824) acredita 236–244, 728–734, 1485–1486, 2405–2406, 3523, 3532–3533, 3540, 3584, 3851 y 4624. Se comprueba riesgo, dos jueces distintos, máximo dos rondas, Fix no duplicado, firma/aceptación y rechazo de candidatos incompatibles. Mantener limitación v1 y S12; evidencia del SHA histórico, no prueba recorrido integral nuevo.
- **Integración:** comparación #169/#176/#177/#178 respecto de `39cbe317`: archivos disjuntos entre los cuatro. #169 diverge desde `28a32e5c` (74 commits propios y 17 del receptor); intersección vacía de archivos cambiados respecto a ancestro común. Revalidar HEAD y controles al integrar. No se ha fusionado ninguna rama.

`globalFull:false`. No NVIDIA ni main.

## Actualización 02/12/2026 — cuatro cortes con CI y Gate correctos

- **P04 #169** `4619661434ca32c8d7dde1573522f3624874603d`: [CI 46823063014](https://github.com/asenbanskaliev/ASEN/actions/runs/46823063014) y Gate 46823063058 correctos, además de los cuatro bancos específicos. [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46823063014/job/143261489071): 4974 pruebas, 4956 correctas, 0 fallos, 18 omitidas; grupos adicionales 78/78 y 109/109. Revisión exacta pendiente; los tres hilos históricos resueltos no equivalen a aprobación del último SHA.
- **CTX-6 #178** `dbb40dd75cf2086688bbac8ecc15044823ef2faf`: [CI 46824665163](https://github.com/asenbanskaliev/ASEN/actions/runs/46824665163), Gate 46824665105, Pi 1.2, arquitectura y rápida correctos. [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/46824665163/job/143266666176) prueba 2945 acredita selector anterior/nueva, defecto conservador y plan persistido intacto. 4981 pruebas, 4965 correctas, 0 fallos, 16 omitidas; grupos adicionales 78/78 y 110/110. CodeRabbit automático omitido por rama no principal; no equivale a aprobación. No activar variante nueva en producción.
- **RPC #177** validado y revisión exacta limpia. **CTX-3 #176** CI/Gate correctos, sin revisión independiente por cuota. Todos los cortes siguen separados; no se ha admitido ni fusionado un candidato conjunto.
- **Coordinación:** equipos A/D reactivados, cinco tareas programadas habilitadas; próximas ventanas locales A 08:06, C 08:18, B 08:30, D 08:42, E 07:54. Orden de revisión compartida A/P04 → D/CTX-3 → E/CTX-6. Último review incluido #177, resumen actualizado 06:01:36 UTC; solicitar siguiente tras intervalo conservador y verificar cuota vigente. No pagar ni duplicar solicitudes. Agrupar integración únicamente con revisión exacta y pruebas verdes.
- **Límites:** los objetivos 16–17 aún requieren medición real comparable y recorrido completo enlazado; los ensayos históricos conservan su alcance, S12 excluido. No confundir ejecución técnica con aceptación integral. `globalFull:false`.
