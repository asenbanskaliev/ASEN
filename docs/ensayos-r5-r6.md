# R5 y R6: protocolo de comparación y compatibilidad Pi

Estado: pruebas deterministas verificadas en la base indicada abajo; los ensayos con proveedor **no se han ejecutado**. Una prueba sintética o una celda de anfitrión no debe convertirse en aceptación integral. No activar ningún carril con credenciales si no se ha verificado coste adicional cero o el propietario no ha aprobado un límite.

## R5 · Rendimiento, calidad y consumo

Comparar el SHA candidato de ASEN con la referencia comparativa 4.9.0 fijada en `ce64a9a708e50c0ca899c8023140e63f29f293e1`; consultar el [dossier comparativo](plan-final-opt-contexto-y-agentes-2026-11-20.md) para la procedencia. No usar la punta de una rama como referencia. Usar el mismo modelo efectivo NVIDIA, esfuerzo, SO, versiones de Node/Pi, herramientas y permisos en cada par. Sellar hash de entrada y criterio externo. Ordenar las parejas alternando A→B/B→A para reducir efectos de orden, con worktrees y estado nuevo en cada ejecución.

| Escenario | Encargo reproducible (fixture propio y benigno) | Oráculo externo |
| --- | --- | --- |
| Directo | Corregir redondeo en una función de cálculo de un único archivo. | Casos de bordes y diff limitado al archivo. |
| Investigación | Localizar el motivo de un resultado incorrecto cruzando un ejemplo, configuración y prueba, sin cambiar el árbol. | Explicación coincide con origen verificable y árbol intacto. |
| Varias unidades | Corregir dos funciones independientes y validar ambas juntas. | Ambas suites verdes; rutas de cambios exactas, cero duplicados y resto del árbol intacto. |

Medir tres repeticiones por escenario y por sistema: **9 pares, 18 ejecuciones**. Guardar para cada proceso la duración de reloj monotónico, el total de tokens si el inventario es completo, y el coste USD sólo cuando se disponga de facturación verificable; si falta, usar `null` en JSON y «desconocido» en el informe. Fallos, omisiones o truncamientos se conservan; no se sustituyen silenciosamente por repeticiones exitosas. Un oráculo externo debe determinar `requirementPassed` y `escapedCriticalDefects`. No usar el juicio del modelo como verificador del cumplimiento. El recibo de proveedor y el digest de evidencia deben corresponder al proceso y no reutilizarse. El informe no registra prompts, credenciales ni datos del usuario.

Entrada existente para admisión (sin red ni modelos):

```bash
ASEN_EXPECTED_SHA="$(git rev-parse HEAD)" ASEN_T16_EVIDENCE=/ruta/recibos.json \
  node --import tsx scripts/flow-closure-report.ts matrix-evidence cierre-16-17-18.json
```

El comparador `src/review/agent-flow-series-comparison.ts` admite recibos independientes en el contrato de `AgentFlowSeriesPair`. No es un productor de recibos ni valida por sí solo su autenticidad. No entregar al informe sintéticos como si fueran mediciones de proveedor. Las 3 pruebas de series y las 4 de comparación A/B ejecutaron con PASS en el [shard de Ubuntu del SHA 96a672b](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535/job/147807224389). El shard completo falló por otros casos; no debe reportarse verde.

## R6 · Pi, separar anfitrión de proveedor

Base observada: `96a672b3814652855f1801de34a43afdca075b67`, [CI 48159241535](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535). En cada SO ejecutaron 60/60 pruebas dedicadas y ocho celdas empaquetadas de anfitrión sin llamadas de modelo. Los tres jobs quedaron rojos en el paso **posterior** de admisión de contratos (`ecosystem-execution-receipts.mjs`, código de salida 1 al lanzar `pi-host-preflight.test.ts`); los recibos de celdas se subieron, pero el cierre agregado no corrió.

| SO | Anfitrión Pi 1.2.0 | Anfitrión Pi 1.6.0 | Con NVIDIA (Pi 1.6.0) |
| --- | --- | --- | --- |
| [Linux](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535/job/147807223802) | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print pendientes |
| [Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535/job/147807223602) | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print pendientes |
| [macOS](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535/job/147807223991) | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print PASS | TUI/RPC/JSON/print pendientes |

Para las 12 celdas de proveedor fijar una única versión y el SHA exacto del candidato. Ejecutar una consulta benigna de sólo lectura por modo con el mismo modelo NVIDIA y un oráculo externo de salida. TUI debe confirmar entrada interactiva; RPC, una respuesta correlacionada; JSON, eventos estructurados y fin observable; print, salida final y código 0. En cada caso exigir recibo correlacionado con el modelo, no forzar cierre si se agota el tiempo, no pedir permisos extra y mantener el árbol intacto. Este ejercicio no acredita Writers autónomos. No mezclar celdas del anfitrión con las de proveedor ni repetir las ya acreditadas en el mismo SHA sólo para llenar la tabla.

## Límite económico previo

Presupuestar **18 ejecuciones R5 + 12 celdas R6** (una ejecución puede consumir varios turnos). Antes de iniciar: fijar el endpoint y tipo de cuenta; verificar que la clave existente esté limitada a una modalidad con coste incremental cero, o conocer la tarifa efectiva por modelo, cupo restante y si admite recargos; limitar máximos de solicitudes/tokens de entrada/salida y evitar reintentos automáticos. Si hay tarifa, el techo se calcula con las cotas de tokens por modelo y las tarifas efectivas, más cargos fijos conocidos si los hubiera; solicitar autorización del límite antes de lanzar. Si tarifa, modalidad o límite no son verificables, **presupuesto desconocido, no ejecutar**. La [información pública de NVIDIA](https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317) sobre acceso de prototipado no acredita el régimen ni confirma cupo de la clave del repositorio. 
