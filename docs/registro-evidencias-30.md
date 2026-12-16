# ASEN: registro de evidencias de los 30 objetivos

Complementa [MATRIZ-30-OBJETIVOS.md](../MATRIZ-30-OBJETIVOS.md), sin alterar sus criterios ni declarar nuevos objetivos cerrados. Corte documental: 10 de diciembre de 2026. **globalFull:false**.

## Fuentes

- **E3**: [run 45491178357](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357), [job 138789597796](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/job/138789597796), [artefacto 14966716482](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/artifacts/14966716482); SHA **0fa0231e67f9c50dee07a17823f6ea98fd7dd53c**. Resultado focalizado: **PASS_REAL_FOCUSED_NVIDIA_FIX_TEST_ONLY**; no acredita el E3 integrado ni la aceptación.
- **S4**: [run 48161882700](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700), [artefacto 16217790743](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700/artifacts/16217790743); SHA **452f0a0bdd52fd3df95123738967aa1ea2a187c9**. R4 simulado, no NVIDIA real.
- **X4**: [run 46076256326](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326), [job 140764643437](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/job/140764643437); SHA **6a75f8ef24bfaab941f25e8e749d7a57512aac83**. R4 Explorer histórico; [artefacto de cierre 16–18 del mismo run](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/artifacts/15235641740), no identificado como recibo individual de Explorer.
- **P16**: [run 44812419140](https://github.com/asenbanskaliev/ASEN/actions/runs/44812419140), [artefacto 14667761928](https://github.com/asenbanskaliev/ASEN/actions/runs/44812419140/artifacts/14667761928); SHA **6fcb9d9fb2df0b8322e088ba97e80acc3fc6f2e9**. Sesiones reales históricas; no comparación E4 ni facturación verificada.
- **M18**: [CI 48161882707](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882707), SHA **452f0a0bdd52fd3df95123738967aa1ea2a187c9**. Pasaron los jobs de matriz Pi Windows, Ubuntu y macOS y la admisión agregada sin proveedores. Este dato acredita la compatibilidad sin modelos probada en esos jobs, no NVIDIA ni otros jobs de la CI.
- **M197**: [CI 48252982429](https://github.com/asenbanskaliev/ASEN/actions/runs/48252982429), SHA **7f6e25af6ac97f0fa177476cddd475a3be4cf13c**. Matrices Pi sin proveedor en tres sistemas y agregado 16–18 verdes; los carriles NVIDIA no se ejecutaron.
- **L18, L22, L23**: [R18/R22/R23 en RESULTADOS-PRUEBAS.md](https://github.com/asenbanskaliev/ASEN/blob/96a672b3814652855f1801de34a43afdca075b67/RESULTADOS-PRUEBAS.md). El SHA fija el documento, no la ejecución. Reportados localmente como reales con OpenAI histórico, sin run ni artefacto remoto asociado verificado. L18: decisión natural; L22: revisión dual sin TUI y desacuerdo sin aceptación; L23: dos Writers concurrentes de un mismo modelo, rutas/hashes acotados y origen intacto.

## Corte verificado del 10 de diciembre · PR #201

- En `c01b34e945ba92aa9d671fc3c3c68e462373ecb9` pasaron [CI](https://github.com/asenbanskaliev/ASEN/actions/runs/48498643447), [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48498643540) y [R3 focal sin proveedores](https://github.com/asenbanskaliev/ASEN/actions/runs/48498643543). Los carriles con modelos omitidos no cuentan como pruebas pasadas.
- La [referencia Pi 1.8.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48498643536) comprobó TUI/RPC/JSON/print y la bienvenida tras `/new` en los tres sistemas. En ese mismo run, Chat → Panel → Cambios usó el Pi 1.6.0 del lock de desarrollo. No equivale a certificar todos los comandos ni a sustituir los requisitos históricos de R6.
- Controles nuevos para 01, 04, 07, 08 y 15: ruta directa sin despacho; dependencias y reapertura de diarios con anfitrión de pruebas; escritura en un único archivo por un proceso fijo, con negativa previa y sin reenvío del aviso incierto. Ver los [límites de cada recorrido](aceptacion-recorridos-agentes.md). Ningún control acredita por sí solo respuesta de modelo, aprobación humana, revisor independiente ni entrega final.

### Revalidación de `ac46695e`

- [Nocturno Pi 1.8.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48506390644): ambos recorridos con teclado pasaron en Linux y macOS. En [Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48506390644/job/149013252754) pasaron los cuatro modos y Chat → Panel → Cambios, pero Perfiles rechazó el ámbito antes del primer selector (`ASEN access context changed`). El controlador agotó su plazo después de ese rechazo. No se probó ratón.
- [CI Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48506389344/job/149013249471): ocho celdas anfitrión Pi 1.2/1.6 pasaron; la generación de evidencias del contrato falló después con estado de subproceso nulo. Esa ejecución no acredita la agregación completa. [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48506389468) y [R3 focal en los tres sistemas](https://github.com/asenbanskaliev/ASEN/actions/runs/48506389371) sí pasaron. El corte brusco es del anfitrión de laboratorio, no un Writer con modelo ni una entrega confirmada.

### Verificación de `7265aab`

- [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48546015230), [matriz Pi 1.8.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48546015321), [R3 focal sin proveedores](https://github.com/asenbanskaliev/ASEN/actions/runs/48546015369) y [CI rápida](https://github.com/asenbanskaliev/ASEN/actions/runs/48546015414) pasaron para `7265aabfd9c31cbba5281d565a80cfbd2e04ba13`. La CI completa se consulta aparte. No se ejecutaron los carriles de proveedores de esta tanda.
- La matriz exacta de Pi incluye los recorridos de Nocturno de Plan y Actividad. No equivale a probar todos los comandos visualmente, a aprobar R6 con modelos ni a completar E4/F.
- Nuevas pruebas de la extensión con anfitrión de prueba: la aclaración conversacional no se despacha al reabrir, una respuesta fija restablece la consulta, un plan estructurado pendiente conserva eventos tras reabrir, y al cambiar de perfil la guía y la guarda adoptan el modo nuevo al turno siguiente. El [recorrido y sus límites](aceptacion-recorridos-agentes.md) distinguen ambos tipos de aclaración. No hay diálogo libre de un modelo ni fusión.

### Verificación de `50bc195`

- [Pi 1.8 exacto](https://github.com/asenbanskaliev/ASEN/actions/runs/48551349476), [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48551349414), [R3 focal sin proveedores](https://github.com/asenbanskaliev/ASEN/actions/runs/48551349693) y [CI rápida](https://github.com/asenbanskaliev/ASEN/actions/runs/48551349362) pasaron para `50bc1958c1532e3fe6dda7b74b4f8178bc45475f`. La matriz de referencia usa Pi 1.8 para Ajustes y Datos; sus controles de privacidad y guardado no equivalen a revisar los 39 comandos ni a ensayar con modelos.
- La [prueba T11 de CI en Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48551349388/job/149168917502) no observó el arranque del ensayo de Pi 1.6.0 con ASEN ni del reintento acotado. Dejó el recibo `NOT_VERIFIED` y observó error de limpieza de ConPTY. Quedó sin medir la geometría de ese ensayo; la matriz Pi 1.8 es un carril distinto y su resultado no lo sustituye.
- El recorrido de dos lectores de laboratorio demuestra que el padre de prueba sólo sintetiza al obtener ambos resultados acotados. El [recorrido](aceptacion-recorridos-agentes.md) no acredita la generación de un grafo ni un despacho sucesor por un modelo.

### Recorrido R3 reforzado en laboratorio

- [Prueba del recorrido](../tests/r3-fix-signed-consent-red-green.test.ts): una prueba de Node detecta el defecto; el plan y el diario ligan la autorización al ámbito; la negativa no escribe. Tras una confirmación simulada e independiente, un proceso fijo corrige un único archivo y ambas comprobaciones de Node pasan. La revisión del workspace corregido se cancela sin llamar al registro si se deniega; si se confirma, dos revisores simulados ven los mismos bytes y el mismo árbol exacto. No se repite la escritura ni se altera HEAD.
- [Control 17](../tests/flow-closure-evidence.test.ts): el informe previo a auditoría bloquea revisores desconocidos, duplicados por equivalencias conocidas de Pi o que también figuran como autores. El informe no concede autoridad.
- Límite: el segundo análisis es del **workspace**. La ruta `todo … judgment-day` de un Fix sigue bloqueada hasta poder verificar la cadena de la corrección y cada hallazgo original. No se usaron proveedores, no hay Writer Pi real ni aceptación humana, y no se cierra E4/F.

## Expediente operativo por candidato

Desde el checkout de ASEN, `npm run --silent traspaso:candidato -- --pr 201` reúne cinco controles de GitHub Actions y, cuando está disponible, la observación complementaria de CodeRabbit en una sola salida. `--json` devuelve el formato de datos; `--snapshot <archivo.json>` usa una instantánea sin red, etiquetada como no autenticada. El expediente sustituye el cruce manual de cabecera de PR, Actions y revisiones: no repite pruebas ni concede permisos. La ausencia de CodeRabbit, una consulta fallida o su aprobación no sustituye ni impide comprobar el recibo independiente de ASEN para el mismo candidato; el expediente sigue mostrando la decisión observada que no haya sido reemplazada por otra, sin evaluar hilos ni sus hallazgos.

La consulta pública usa cuatro lecturas, sin credenciales, y revalida el candidato al final. No muestra como vigentes pruebas o revisiones de otro SHA. Diferencia reintentos, fallos, omisiones, datos parciales y consultas no disponibles. No abre diarios ni lee logs, memorias o cuerpos de revisiones. Su veredicto no acredita modelos reales, aceptación, fusión ni cierre global.

## Búsqueda asistida de evidencia sobre el SHA

`npm run --silent evidencia:buscar -- --sinonimos -- 'se interrumpió la sesión al modificar un archivo; comprobar el árbol de trabajo antes de repetir'` usa el HEAD confirmado. Con `--sha <sha-completo>` exige un commit local exacto. Sin `--sinonimos` sólo se calculan coincidencias literales. No se modifican herramientas de Pi ni CodeGraph. La búsqueda lee TypeScript rastreado en las áreas de agentes, ciclo de vida, evidencia, revisión y skills; no lee el árbol de trabajo ni llama a proveedores.

Las seis equivalencias inglés/español son un carril explícito de hasta dos fragmentos adicionales. No reemplaza ninguna de las seis filas literales y comparte un límite de 40 KiB de evidencia. No expande símbolos, citas, rutas o SHA originales ni decide entre dos interpretaciones. Una búsqueda limitada se declara parcial; fragmentos candidatos no equivalen a pruebas pasadas ni a una acción autorizada.

Validación con `node scripts/bench-evidence-search.mjs`: 30 preguntas congeladas y 24 nuevas. En el primer grupo las respuestas con todas las anclas pasaron de **9/24 a 14/24**; en el nuevo, de **5/14 a 13/14** (paráfrasis **1/10 a 9/10**, identificadores exactos **4/4** en ambos). No se desplazaron filas literales; ninguna negativa ni ambigua activó sugerencias adicionales. Al conservar todas las filas literales, el volumen de evidencia creció un **7,6 % y 15,5 %**, respectivamente. En el índice ya preparado, p95 **0,43 → 0,68 ms** en una medición local; preparar 180 archivos llevó ~410 ms. Son métricas del buscador local, no de respuesta de un modelo ni de CodeGraph. Por eso se habilita sólo con la opción explícita.

### Comparación con otras referencias

En los mismos archivos rastreados y las mismas preguntas, no se incorporó otro buscador ni índice:

- [Aider](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/repomap.py#L365-L558): aproximación local con AST de TypeScript y ranking de relaciones, no Aider ejecutado. En 54 consultas mantuvo las 27 completas del buscador asistido y añadió ~241 kB sin más anclas. En ocho consultas específicas de relaciones, pasó de 2/8 a 4/8; es evidencia preliminar para una acción separada, no para el buscador general.
- [Zoekt](https://github.com/sourcegraph/zoekt/blob/d241b5db80f794c3fd4a64e11c4a45bc5e86a63c/README.md): binario real, sin ctags ni servidor. Coincidió con `git grep` y `rg` en los conjuntos de ruta y línea de 90 consultas literales (4/38 preguntas positivas completas como frase íntegra; 59/59 oráculos existentes al preguntarlos por separado). En modo CLI en frío, p95 observado 92,95 ms frente a 20,59 ms con Git y 13,26 ms con rg. Esto no mide un servidor persistente ni comprensión de sinónimos.
- [Continue](https://github.com/continuedev/continue/blob/5522c6f44ca0ac3528b37244818fbfa39b5af470/core/indexing/FullTextSearchCodebaseIndex.ts#L25-L35): dos aproximaciones SQLite FTS5 de su búsqueda léxica, no ejecución del producto completo. Entre 11 y 15/38 completas frente a 27/38 con equivalencias manuales de ASEN. Ambas devolvieron fragmentos en 16/16 consultas sin evidencia, frente a 14/16 en ASEN. El resultado literal no debe confundirse con confirmación.

## Matriz de trazabilidad

En las filas piloto 09, 13 y 18, «Frente» remite al reparto ya documentado y «Caso» al arnés o prueba exacta de ese objetivo. El caso describe qué ejecutar, no prueba que se haya ejecutado en el candidato. Los estados y las evidencias con SHA conservan el alcance indicado en este registro.

| Nº | Objetivo | Tipo y estado de evidencia | Alcance o falta |
|---|---|---|---|
| 01 | Resolver o delegar | Real local parcial | L18 directo, ambiguo y delegado; reapertura de un plan de aclaración sin despacho probada en anfitrión de prueba, no con modelo |
| 02 | Dos modos | Real local parcial | L18 y cambio de perfil de sesión probado al turno siguiente en anfitrión de prueba; falta recorrido con modelo |
| 03 | Investigar cuando hace falta | Real histórico parcial | X4 Explorer; falta necesidad, utilidad y límites del padre |
| 04 | Tareas y dependencias | Pendiente real | Falta recorrido natural con unidades independientes y sucesora |
| 05 | Dos Writers simultáneos | Real local parcial | L23 solapamiento y escrituras aisladas; falta disparo natural con modelos distintos |
| 06 | Ampliación sin conceder permisos | Pendiente real | Falta autorización nueva y rechazo de ampliación en ejecución real |
| 07 | Resultado una sola vez | Pendiente en candidato | L23 no prueba entrega padre-hijo tras reinicio |
| 08 | Continuidad tras fallo seguro | Simulado parcial | S4 acotado; falta recorrido natural con proveedor en candidato |
| 09 | Cambiar de modelo | Simulado; real histórico parcial | S4 simula el 429; X4 sólo Explorer, no Writer de extremo a extremo. [Frente A](../COORDINACION-CIERRE-30.md) · [Caso](../scripts/r4-model-fallback.mjs) |
| 10 | Modelo principal del perfil | Real local parcial | L23 solicitado coincide con efectivo; falta recibo tras reanudación |
| 11 | Verificación según riesgo | Real histórico/local parcial | L22, E3 enfocados; no acreditan todas las rutas de riesgo |
| 12 | Revisión completa | Real local parcial | L22 autorización firmada, desacuerdo y no aceptación; falta recorrido positivo exacto |
| 13 | Dos jueces y correcciones limitadas | Real histórico/local parcial | E3 Fix/test focalizado NVIDIA; L22 no lanzó corrector; falta ciclo integrado con nuevos consentimientos y segunda revisión. [Frente B](../COORDINACION-CIERRE-30.md) · [Caso](../tests/r3-fix-signed-consent-red-green.test.ts) |
| 14 | Preguntar lo imprescindible | Real local parcial | L18 pregunta ambigua; respuesta fija y continuación de sólo lectura en anfitrión de prueba; falta diálogo real |
| 15 | Seguridad y control de cambios | Real local parcial | L18 sin escrituras, L22 sin entrega, L23 acota rutas; no certificación integral |
| 16 | Tiempos, tokens, calidad y costes | Real histórico parcial | P16 no sustituye E4 comparativa; coste no observado sigue desconocido |
| 17 | Recorrido completo real | Pendiente integral | E3, X4 y L18/L22/L23 acreditan cortes separados, no un candidato exacto con E4/F |
| 18 | Compatibilidad de Pi | Automatizado parcial | M18 confirma Pi 1.2.0 y 1.6.0 sin modelos; 7265aab confirma Pi 1.8.0 en los tres sistemas; falta matriz con modelos. [Frente C](../COORDINACION-CIERRE-30.md) · [Caso](../scripts/pi-support-matrix.mjs) |
| A01 | Modos | Real local parcial | L18 y cambio de perfil de sesión probado al turno siguiente en anfitrión de prueba; falta recorrido con modelo |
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

## Recorridos de aceptación añadidos

El [control directo y el recorrido coordinado con reinicio](aceptacion-recorridos-agentes.md) cubren límites de 01, 04–08, 11–14 y 17 sin sustituir sus criterios. El diseño no es un resultado de ensayo; conservar abiertas las filas que no tienen evidencia integral.

## Retención de los artefactos

Fechas UTC y SHA-256 devueltos por la API de GitHub Actions el 9 de diciembre de 2026. Estos datos permiten identificar un ZIP recuperado; **no** acreditan que exista una copia duradera ni que se haya recalculado su hash.

| Evidencia | Artefacto | Caducidad UTC | SHA-256 del ZIP según GitHub |
|---|---|---|---|
| X4 agregado 16–18; no es el recibo Explorer | [15235641740](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/artifacts/15235641740) | 2026-12-11 22:30:21 | `8ee49809d6793779511368d273ba047d0ffa901e200fbc29b2cd94afba6a580c` |
| S4: R4 Writer simulado | [16217790743](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700/artifacts/16217790743) | 2026-12-15 21:09:33 | `6eade48d5f70f73f8bd0f5a997b14b5d8a884af71907608f8f8739a3bc37c70f` |
| P16 histórico de solo lectura | [14667761928](https://github.com/asenbanskaliev/ASEN/actions/runs/44812419140/artifacts/14667761928) | 2026-12-20 20:35:06 | `541c1205ac2e16a36b6b6e2f149843cd3e1c50d5e7265826e3a7019126ce0abc` |
| M197 agregado Pi 16–18, sin proveedor | [16260295838](https://github.com/asenbanskaliev/ASEN/actions/runs/48252982429/artifacts/16260295838) | 2026-12-23 07:41:50 | `de5c8803857893192287c3dd25090706be9fb63a55a33d75a46fcad1594b80c7` |
| E3 focalizado con consentimiento de prueba | [14966716482](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/artifacts/14966716482) | 2026-12-24 21:28:41 | `1f53e831a5826f2a518064883471fea36554380fa2220c6946be7be8b56cd4d3` |

Extracto verificado del [job X4](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/job/140764643437), sin rutas de máquina, identificadores de sesión ni registros completos: `PASS_CONTROLLED_429_REAL_CHILD_FALLBACK`; 1 HTTP 429 local, clasificación `rate_limit`, 1 consentimiento, 1 cambio, 1 solicitud a NVIDIA y HTTP 200; contexto conservado y Git limpio. No prueba Writer, reinicio del Pi padre ni facturación. El job registró la carga de otro ZIP individual (15235360531), pero ya no figuraba en el inventario del run ni se pudo descargar en esta comprobación.
