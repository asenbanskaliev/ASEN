# ASEN: registro de evidencias de los 30 objetivos

Complementa [MATRIZ-30-OBJETIVOS.md](../MATRIZ-30-OBJETIVOS.md), sin alterar sus criterios ni declarar nuevos objetivos cerrados. Corte documental: 8 de diciembre de 2026. **globalFull:false**.

## Fuentes

- **E3**: [run 45491178357](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357), [job 138789597796](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/job/138789597796), [artefacto 14966716482](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/artifacts/14966716482); SHA **0fa0231e67f9c50dee07a17823f6ea98fd7dd53c**. Resultado focalizado: **PASS_REAL_FOCUSED_NVIDIA_FIX_TEST_ONLY**; no acredita el E3 integrado ni la aceptación.
- **S4**: [run 48161882700](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700), [artefacto 16217790743](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700/artifacts/16217790743); SHA **452f0a0bdd52fd3df95123738967aa1ea2a187c9**. R4 simulado, no NVIDIA real.
- **X4**: [run 46076256326](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326), [job 140764643437](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/job/140764643437); SHA **6a75f8ef24bfaab941f25e8e749d7a57512aac83**. R4 Explorer histórico; [artefacto de cierre 16–18 del mismo run](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/artifacts/15235641740), no identificado como recibo individual de Explorer.
- **P16**: [run 44812419140](https://github.com/asenbanskaliev/ASEN/actions/runs/44812419140), [artefacto 14667761928](https://github.com/asenbanskaliev/ASEN/actions/runs/44812419140/artifacts/14667761928); SHA **6fcb9d9fb2df0b8322e088ba97e80acc3fc6f2e9**. Sesiones reales históricas; no comparación E4 ni facturación verificada.
- **M18**: [CI 48161882707](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882707), SHA **452f0a0bdd52fd3df95123738967aa1ea2a187c9**. Pasaron los jobs de matriz Pi Windows, Ubuntu y macOS y la admisión agregada sin proveedores. Este dato acredita la compatibilidad sin modelos probada en esos jobs, no NVIDIA ni otros jobs de la CI.
- **L18, L22, L23**: [R18/R22/R23 en RESULTADOS-PRUEBAS.md](https://github.com/asenbanskaliev/ASEN/blob/96a672b3814652855f1801de34a43afdca075b67/RESULTADOS-PRUEBAS.md). El SHA fija el documento, no la ejecución. Reportados localmente como reales con OpenAI histórico, sin run ni artefacto remoto asociado verificado. L18: decisión natural; L22: revisión dual sin TUI y desacuerdo sin aceptación; L23: dos Writers concurrentes de un mismo modelo, rutas/hashes acotados y origen intacto.

## Matriz de trazabilidad

| Nº | Objetivo | Tipo y estado de evidencia | Alcance o falta |
|---|---|---|---|
| 01 | Resolver o delegar | Real local parcial | L18 directo, ambiguo y delegado; falta reanudar plan sin despacho |
| 02 | Dos modos | Real local parcial | L18 no prueba cambio de perfil en sesión |
| 03 | Investigar cuando hace falta | Real histórico parcial | X4 Explorer; falta necesidad, utilidad y límites del padre |
| 04 | Tareas y dependencias | Pendiente real | Falta recorrido natural con unidades independientes y sucesora |
| 05 | Dos Writers simultáneos | Real local parcial | L23 solapamiento y escrituras aisladas; falta disparo natural con modelos distintos |
| 06 | Ampliación sin conceder permisos | Pendiente real | Falta autorización nueva y rechazo de ampliación en ejecución real |
| 07 | Resultado una sola vez | Pendiente en candidato | L23 no prueba entrega padre-hijo tras reinicio |
| 08 | Continuidad tras fallo seguro | Simulado parcial | S4 acotado; falta recorrido natural con proveedor en candidato |
| 09 | Cambiar de modelo | Simulado; real histórico parcial | S4 simula el 429; X4 sólo Explorer, no Writer de extremo a extremo |
| 10 | Modelo principal del perfil | Real local parcial | L23 solicitado coincide con efectivo; falta recibo tras reanudación |
| 11 | Verificación según riesgo | Real histórico/local parcial | L22, E3 enfocados; no acreditan todas las rutas de riesgo |
| 12 | Revisión completa | Real local parcial | L22 autorización firmada, desacuerdo y no aceptación; falta recorrido positivo exacto |
| 13 | Dos jueces y correcciones limitadas | Real histórico/local parcial | E3 Fix/test focalizado NVIDIA; L22 no lanzó corrector; falta ciclo integrado con nuevos consentimientos y segunda revisión |
| 14 | Preguntar lo imprescindible | Real local parcial | L18 una pregunta ambigua; falta registrar respuesta y continuación |
| 15 | Seguridad y control de cambios | Real local parcial | L18 sin escrituras, L22 sin entrega, L23 acota rutas; no certificación integral |
| 16 | Tiempos, tokens, calidad y costes | Real histórico parcial | P16 no sustituye E4 comparativa; coste no observado sigue desconocido |
| 17 | Recorrido completo real | Pendiente integral | E3, X4 y L18/L22/L23 acreditan cortes separados, no un candidato exacto con E4/F |
| 18 | Compatibilidad de Pi | Automatizado parcial | M18 confirma Pi 1.2.0 y 1.6.0 en tres sistemas sin modelos; falta la matriz NVIDIA |
| A01 | Modos | Real local parcial | L18 no prueba cambio de perfil en sesión |
| A02 | Decisión automática | Real local parcial | L18 tres casos; falta degradación explícita ante fallo del clasificador |
| A03 | Independencia | Real local parcial | L22 sesiones/modelos distintos no prueban proveedores independientes; L23 mismo modelo |
| A04 | Explorer | Real histórico parcial | X4 acotado; falta utilidad del contexto en candidato |
| A05 | Unidades ODD | Pendiente real | L18 delegación sin ejecución completa de unidades y dependencias |
| A06 | Hijos automáticos | Real histórico parcial | X4 Explorer; no todos los hijos desde el padre Pi |
| A07 | Dos Writers | Real local parcial | L23 dos procesos con el mismo modelo; falta flujo natural y dos modelos |
| A08 | Permisos | Real local parcial | L22 autorización sólo de evidencia sin autoridad Writer; falta consentimiento y rechazo de alcance en ciclo real |
| A09 | Continuidad | Simulado parcial | S4 acotado; falta reinicio real de lote paralelo sin repetición |
| A10 | Verificación | Real histórico/local y simulado parcial | E3 Fix/test focalizado, L22 desacuerdo, S4 no es revisión real |
| A11 | Contexto | Pendiente comparativa | P16 no acredita reducción con calidad comparable en idéntica tarea |
| A12 | Aceptación | Pendiente integral | No hay candidato único con E4/F, CI, Release Gate y aceptación verificadas |

Un run verde no prueba todos sus jobs; un artefacto histórico no acredita otro árbol; simulación y autoauditoría no sustituyen prueba real ni revisión independiente. Auditoría automatizada independiente no constituye aceptación humana ni habilita Writer o fusión.
