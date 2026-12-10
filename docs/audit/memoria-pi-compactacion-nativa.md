# Memoria tras compactar en Pi 1.8: conservar el checkpoint nativo

## Comparación y decisión

- Engram (revisión `2b5772c`, [contrato Pi](https://github.com/Gentleman-Programming/engram/blob/2b5772c73db00d5c6292fdbf69a76c48af7a9214/plugin/pi/README.md#compaction-recovery)): archiva el resumen de compactación con la identidad efectiva de su servidor y comunica el resultado a la sesión correcta. Distingue un fallo definitivo de un resultado de guardado incierto.
- Pi 1.8.0 entrega en `session_compact` la entrada `compactionEntry` ya incorporada a su gestor, con `id`, `summary` y `firstKeptEntryId`. La entrada puede contener también estado de prompt y herramientas. ASEN usa el evento para avisos y estado, no para escribir otra memoria.
- Decisión: no copiar automáticamente texto generado, el prompt ni el estado de herramientas a SQLite. Un resumen de Pi puede contener datos privados no etiquetados. Redactar patrones conocidos no prueba su ausencia. La sesión de Pi ya dispone de una copia; además, el resumen no otorga permisos ni reanuda trabajos de ASEN.

Si hiciera falta recuperar contexto de otro inicio, la alternativa para evaluar es
usar únicamente notas curadas y vigentes del mismo proyecto, o una referencia a la entrada
nativa sin copiar su contenido. Tal referencia tendría que ligar proyecto, sesión y rama
y revalidar la entrada al leer. No se publica un aviso, índice de referencias ni archivo
de recuperación nuevo como resultado de este ensayo.

## Ensayo reproducible

`node scripts/bench-memory-pi-compaction-rpc.mjs <directorio-del-paquete-pi-1.8.0>`

Pi real: dos proyectos, dos procesos RPC intercalados, archivo de sesión
creado por su propio gestor y dos procesos nuevos que vuelven a abrir los archivos.
La extensión **de prueba** entrega un resumen sintético fijo al hook
`session_before_compact`; Pi ejecuta el recorrido RPC, emite el evento de éxito,
persiste la entrada y la vuelve a presentar en los mensajes de la sesión correcta.
El proveedor señuelo en bucle local recibió cero peticiones. El ensayo no usa
credenciales ni historiales personales.

Resultado en Linux/Node 24.22.3: una sola entrada y un solo evento nativo por sesión,
sin marcador ajeno; se ignora deliberadamente el acuse de un RPC y se termina
ese proceso **después** de observar la entrada en disco. La reapertura no escribe
otro checkpoint y restaura el contenido. No acredita fallo antes de persistir,
pérdida de energía, calidad de resúmenes ni continuidad entre sesiones distintas.
