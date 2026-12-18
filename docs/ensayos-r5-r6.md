# R5 y R6: protocolo de comparación y compatibilidad Pi

Estado: pruebas deterministas verificadas en la base indicada abajo; los ensayos con proveedor **no se han ejecutado**. Una prueba sintética o una celda de anfitrión no debe convertirse en aceptación integral. No activar ningún carril con credenciales si no se ha verificado coste adicional cero o el propietario no ha aprobado un límite.

## Preflight reproducible, sin proveedor

Antes de ejecutar el bloque, exporta `ASEN_EXPECTED_SHA` con el SHA completo de la rama de la PR que vas a validar y sitúate en ese commit. En GitHub Actions con `pull_request`, usa `github.event.pull_request.head.sha` para ambos; `GITHUB_SHA` puede identificar la fusión de prueba, no el candidato.

```bash
if ! actual_sha=$(git rev-parse --verify HEAD) ||
   [ "$actual_sha" != "${ASEN_EXPECTED_SHA:-}" ]; then
  printf '%s\n' 'El checkout no coincide con ASEN_EXPECTED_SHA.' >&2
  exit 1
fi
node scripts/r5-r6-preflight.mjs "$ASEN_EXPECTED_SHA" --pi-version 1.8.0 > plan-r5-r6.json &&
  node --test tests/r5-r6-preflight.test.mjs
```

El esquema `asen.r5-r6-preflight/v2` fija el SHA, la referencia comparativa 4.9.0, dos series R5 separadas con Pi 1.2.0 y, con esa opción explícita, las 12 celdas requeridas de R6 con Pi 1.8.0. Pi 1.6.0 se enumera aparte como ampliación opcional, no programada. Si se omite `--pi-version`, R6 mantiene el valor histórico de Pi 1.2.0. El documento resultante es un **plan**, no ejecuta ni acredita las sesiones. Incluye tiempos máximos propuestos de ocho minutos por sesión R5 y dos por celda R6; el futuro arnés debe imponer los topes antes de consumir y detener el carril afectado ante desviaciones del resultado esperado o pruebas incompatibles, conservando el resultado parcial. No enviar secretos al generador ni permitir que un presupuesto estimado active el proveedor.

Sin cotas, los máximos de solicitudes, tokens y coste son `null`. La opción `--limits-json` acepta exactamente ocho enteros: `r5RequestsPerRun`, `r6RequestsPerCell` (debe ser 1), `inputTokensPerRequest`, `outputTokensPerRequest`, `inputMicrosPerMillion`, `outputMicrosPerMillion`, `fixedMicrosPerRequest` y `fixedMicrosTotal`. Las tarifas usan **micros de USD** (un dólar = 1.000.000 micros); el cálculo suma ambos tipos de token y los cargos fijos y redondea hacia arriba a micros enteros. Si el proveedor factura por solicitud con otro redondeo o aplica mínimos, reflejar ese margen en la cota fija. Estas cifras son una estimación condicional, no facturación real ni verificación de tarifa. La salida siempre mantiene `authorizedToExecute:false`, incluso si la estimación es cero.

## R5 · Rendimiento, calidad y consumo

**No repetir P16 histórico.** El [run 44812419140](https://github.com/asenbanskaliev/ASEN/actions/runs/44812419140/job/136552145049), ASEN `6fcb9d9` y la referencia comparativa 4.9.0, acreditó 18 sesiones RPC auténticas de sólo lectura sin herramientas: 17 nuevas y [una recuperada](https://github.com/asenbanskaliev/ASEN/actions/runs/44811868817/job/136550401791). Las salidas esperadas fueron 9/9 para ASEN y 8/9 para la referencia; mediana observada 3.071 ms y 2.639 ms, respectivamente. Son métricas del experimento histórico, no medición del candidato actual ni equivalencia multiagente. No se verificó facturación. Reutilizar su arquitectura de capturas correlacionadas, aislamiento y referencia fijada, no trasplantar sus recibos al candidato actual ni la autorización histórica.

Mantener dos informes independientes:

1. **Guía interna:** ASEN conservador (`ASEN_CONTEXT_GUIDANCE_VARIANT=anterior`) frente a ASEN optimizado (`nueva`), en el **mismo SHA**. Registrar la variante efectiva al activar la extensión, no sólo el valor solicitado. Mide el selector de composición de la guía [#178](https://github.com/asenbanskaliev/ASEN/pull/178); no aísla optimizaciones que no controla.
2. **Equivalencia externa:** ASEN conservador (valor predeterminado del host actualmente, salvo configuración explícita) frente a la referencia completa 4.9.0, fijada en `ce64a9a708e50c0ca899c8023140e63f29f293e1`. Consultar el [dossier comparativo](plan-final-opt-contexto-y-agentes-2026-11-20.md) para la procedencia. No usar la punta de una rama ni cambiar la variante después de ver resultados. Si se propone poner la variante optimizada en producción, exigir su propia comparativa externa con la configuración efectiva del candidato, sin trasladar la evidencia conservadora.

En cada par usar Pi 1.2.0, el mismo modelo efectivo NVIDIA, esfuerzo, SO, Node, entradas, herramientas y permisos comparables. Si la referencia no ofrece una configuración comparable, guardar el bloqueo, no inferir paridad. Alternar A→B/B→A, aislar worktrees y sesión nueva para cada proceso, sellar el digest del fixture y del criterio externo, y no reutilizar recibos entre series.

| Escenario | Encargo reproducible (fixture propio y benigno) | Oráculo externo |
| --- | --- | --- |
| Directo | Corregir redondeo en una función de cálculo de un único archivo. | Casos de bordes y diff limitado al archivo. |
| Investigación | Localizar el motivo de un resultado incorrecto cruzando un ejemplo, configuración y prueba, sin cambiar el árbol. | Explicación coincide con origen verificable y árbol intacto. |
| Varias unidades | Corregir `subtotal` y `descuento` en unidades independientes; corregir `total` sólo después de validar e integrar ambas. | Dependencias y orden observados en el padre; pruebas conjuntas, rutas exactas, cero duplicados y resto del árbol intacto. |

**Fixture compuesto `calculo-compuesto/v1`.** Las rutas permitidas son `fixture/subtotal.mjs`, `fixture/descuento.mjs` y `fixture/total.mjs`, una por unidad. Los casos de referencia quedan en el plan: subtotal = cantidad × precio en céntimos; descuento = subtotal × puntos base / 10.000, redondeado al céntimo más cercano con los medios céntimos hacia arriba; total = subtotal − descuento. Al construir el fixture, conservar esas pruebas fuera de las superficies de escritura. El preflight define vectores y expectativas; su CLI no materializa ni ejecuta un arnés. Las pruebas offline materializan un banco **sintético** en un directorio temporal, con el verificador separado de las rutas editables, y comprueban los cuatro vectores, el orden, la entrega única y los negativos. Esto valida el banco, no Pi ni sus agentes, ni el reinicio de un proceso real.

Probar aparte dos variantes de resiliencia sobre el mismo grafo. En **cancelación**, el anfitrión cancela un predecesor activo antes de entregar; en **fallo**, el anfitrión provoca un fallo de validación controlado antes de ese mismo límite. El dependiente no debe iniciarse, no debe publicarse ningún resultado ni repetirse el Writer en silencio. Comprobar el estado tras reinicio con un verificador del anfitrión sin llamadas al modelo; cualquier reanudación con proveedor es otro ensayo y no se autoriza aquí. Un fallo previsto por el fixture no equivale a una regresión; sí lo son otro resultado, activación del dependiente, entrega, reintento o recibo incompleto.

Medir tres repeticiones por escenario en cada serie: **9 pares nominales + 6 de resiliencia = 30 ejecuciones por serie, 60 en total**. Guardar por proceso éxito, fallos, duración monotónica, turnos, solape de procesos, revisiones y permisos solicitados; tokens de entrada/salida y uso de caché sólo cuando el inventario los confirme; coste USD sólo con facturación verificable. El informe offline admite `null` para métricas ausentes y las conserva como desconocidas. El adaptador de admisión `compareAgentFlowAB` exige identidad, huellas, contexto efectivo, resultado del oráculo y `durationMs` entero positivo; si falta un campo obligatorio, conservar el recibo parcial fuera de la admisión. `totalTokens` y `costUsd` pueden ser `null` en ese contrato, pero tokens desconocidos bloquean el par nominal; coste desconocido no equivale a cero. Fallos, omisiones o truncamientos se conservan; no se sustituyen silenciosamente por repeticiones exitosas. Un oráculo externo debe determinar `requirementPassed` y `escapedCriticalDefects`. No usar el juicio del modelo como verificador del cumplimiento. El recibo de proveedor y el digest de evidencia deben corresponder al proceso y no reutilizarse. El informe no registra prompts, credenciales ni datos del usuario.

Entrada existente para **admisión de los nueve pares nominales de equivalencia externa** (sin red ni modelos):

```bash
ASEN_EXPECTED_SHA="$(git rev-parse HEAD)" ASEN_T16_EVIDENCE=/ruta/recibos.json \
  node --import tsx scripts/flow-closure-report.ts matrix-evidence cierre-16-17-18.json
```

El comparador `src/review/agent-flow-series-comparison.ts` admite recibos independientes en el contrato de `AgentFlowSeriesPair`. No es un productor de recibos ni valida por sí solo su autenticidad. No admite los resultados del A/B interno ni los de resiliencia en esa misma serie; se presentan aparte, sin reconvertir ASEN optimizado en una supuesta referencia ni declarar cerrada la admisión automática de ambas comparativas. No entregar al informe sintéticos como si fueran mediciones de proveedor. Las 3 pruebas de series y las 4 de comparación A/B ejecutaron con PASS en el [shard de Ubuntu del SHA 96a672b](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535/job/147807224389). El shard completo falló por otros casos; no debe reportarse verde.

## Informe separado R5 (no constituye admisión E4/T16)

```bash
node scripts/r5-e4-report.mjs < observaciones-r5.json > informe-r5.json
node --test tests/r5-e4-report.test.mjs
```

El clasificador no ejecuta Pi, no usa red y no admite evidencias para la puerta 16. Recibe un documento `asen.r5-observations/v1` con `candidateSha`, `source` (`sintetico` o `evidencia-declarada`) y observaciones normalizadas con los campos que fija el módulo. Deriva la identidad de cada ejecución del preflight: SHA, variante efectiva y Pi deben coincidir. Rechaza reutilización de sesión o hash de recibo entre series y conserva las ejecuciones ausentes como bloqueos. El origen declarado y los datos del oráculo son afirmaciones: requieren un verificador independiente antes de informar resultados reales.

Produce cuatro secciones: interna nominal, interna de resiliencia, externa nominal y externa de resiliencia. Exige comparabilidad de entrada, herramientas, permisos, oráculo, SO, Node, Pi, modelo, esfuerzo y número de Writers dentro de cada par. Los pares nominales exigen finalización, duración positiva y tokens conocidos; los de resiliencia esperan un estado terminal específico, sin dependiente, entrega, reintento ni reejecución tras reiniciar. En ambos grupos retiene el coste como `null` si no consta y nunca lo valida como facturación. No sustituir el clasificador oficial ni reutilizar su salida como autorización.

## R6 · Pi, separar anfitrión de proveedor

Base observada: `7f6e25af6ac97f0fa177476cddd475a3be4cf13c`, [CI 48252982429](https://github.com/asenbanskaliev/ASEN/actions/runs/48252982429). Los tres trabajos de anfitrión y la agregación terminaron en verde sin llamadas de modelo. No heredar esa evidencia a otro SHA.

| SO | Anfitrión Pi 1.2.0 | Anfitrión Pi 1.6.0 | Proveedor Pi 1.2.0 | Proveedor Pi 1.6.0 |
| --- | --- | --- | --- | --- |
| [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/48252982429/job/148127692304) | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print PASS | 4 pendientes | 4 opcionales, no programadas |
| [Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48252982429/job/148127692288) | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print PASS | 4 pendientes | 4 opcionales, no programadas |
| [macOS](https://github.com/asenbanskaliev/ASEN/actions/runs/48252982429/job/148127697985) | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print PASS | 4 pendientes | 4 opcionales, no programadas |

El [plan operativo de E4](plan-final-opt-contexto-y-agentes-2026-11-20.md) exige una matriz **del anfitrión** en Pi 1.2.0. La tabla anterior conserva la evidencia histórica de anfitrión y el alcance histórico del proveedor. Para el candidato actual, el comando de arriba planifica por separado las primeras 12 consultas **de proveedor** con Pi 1.8.0, siempre sobre el SHA exacto del candidato; las 12 consultas opcionales con Pi 1.6.0 no se programan. La [puerta 18 implementada](../src/runtime/agents/flow-closure-evidence.ts) admite la matriz completa de una sola versión, 1.2.0, 1.6.0 o 1.8.0, y exige `modelCalls === 0`: sólo acredita el anfitrión, no las consultas de proveedor de este protocolo. Ejecutar una consulta benigna de sólo lectura por modo con el mismo modelo NVIDIA y un oráculo externo de salida. TUI debe confirmar entrada interactiva; RPC, una respuesta correlacionada; JSON, eventos estructurados y fin observable; print, salida final y código 0. En cada caso exigir recibo correlacionado con el modelo, no forzar cierre si se agota el tiempo, no pedir permisos extra y mantener el árbol intacto. Este ejercicio no acredita Writers autónomos. No mezclar celdas del anfitrión con las de proveedor ni repetir las ya acreditadas en el mismo SHA sólo para llenar la tabla.

### Corte de verificación del PR #201

En `e4afc7e2364947d4a80104e784af7875b10ff20d`, la [agregación de Pi 1.8.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958341/job/150231425356) acreditó 12/12 celdas del anfitrión sin proveedor: TUI, RPC, JSON y print en [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958341/job/150226780790), [Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958341/job/150226780201) y [macOS](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958341/job/150226780879). La [agregación de Pi 1.6.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958678/job/150232421070) acreditó otras 12/12 por separado, sin mezclar versiones.

Ambas matrices quedaron **listas para auditoría independiente**, no aceptadas automáticamente. No acreditan respuestas de un proveedor, ejecución autónoma del hijo autenticado ni 16/17. Esta evidencia histórica no añade consultas ni acredita la matriz de proveedor planificada arriba.

## Límite económico previo

Presupuestar **60 ejecuciones R5 + 12 celdas R6 requeridas** (una ejecución puede consumir varios turnos). `budget` cubre ese alcance; `budgetIncludingOptionalR6` incluye 12 celdas adicionales de Pi 1.6.0, sin activarlas. Antes de iniciar: fijar el endpoint y tipo de cuenta; verificar que la clave existente esté limitada a una modalidad con coste incremental cero, o conocer la tarifa efectiva por modelo, cupo restante y si admite recargos; limitar máximos de solicitudes/tokens de entrada/salida y evitar reintentos automáticos. Si hay tarifa, el techo se calcula con las cotas de tokens por modelo y las tarifas efectivas, más cargos fijos conocidos si los hubiera; solicitar autorización del límite antes de lanzar. Si tarifa, modalidad o límite no son verificables, **presupuesto desconocido, no ejecutar**. La [información pública de NVIDIA](https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317) sobre acceso de prototipado no acredita el régimen ni confirma cupo de la clave del repositorio.
