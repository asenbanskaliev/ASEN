# Memoria de Pi: recuerdos fijados y presupuesto de contexto

Comparación contra el árbol de `97a84787214523ac2dde1f204ad67be7d54ba7cd`.
Se reprodujeron dos fallos antes de corregir: un resumen anterior largo desplazaba
un recuerdo fijado que no coincidía con la consulta y cortar un carácter multibyte
producía U+FFFD, llegando a superar el presupuesto declarado.

Pi ahora presenta primero los recuerdos fijados, luego el resumen y las notas
recientes. Se mantienen los topes: tres fijados, tres recientes sólo al inicio,
cuatro coincidencias FTS, 2.048 bytes para el bloque base y 4.096 para el
conjunto. El formateador genérico mantiene el orden previo salvo petición
explícita de prioridad. El corte en bytes respeta los límites UTF-8. No se toca
la base, el ranking, el alcance por proyecto, la admisión ni los permisos.

## Comparación repetible

Ejecutar `node --import tsx scripts/bench-memory-context-pressure.mts` en la
candidata y copiar **sólo ese script** al árbol base para ejecutarlo allí.
Se usan SQLite real, 20 casos sintéticos (inicio/continuación, resumen ausente y
cuatro longitudes, ASCII/Unicode), 50 observaciones por caso tras 10 de
calentamiento, Node 24.22.3 en Linux, sin proveedores ni modelos.

| Señal | Base | Candidata |
|---|---:|---:|
| Regla fijada visible | 8/20 | 20/20 |
| Coincidencia de consulta visible | 20/20 | 20/20 |
| Final del resumen visible | 6/20 | 4/20 |
| Sin U+FFFD añadido | 16/20 | 20/20 |
| Filtraciones del proyecto ajeno | 0/20 | 0/20 |
| Bytes totales emitidos | 30.012 | 30.002 |

Se sacrifica el final del resumen en dos casos bajo presión. Es intencional:
la decisión fijada tiene prioridad sobre la cola del resumen. No se promete
que cualquier contenido fijado que exceda sus topes aparezca íntegro.
En el banco previo de 12 escenarios heterogéneos quedaron idénticos los
2.919 bytes, el 12/16 de hechos esperados y la única exposición en el
escenario de ficción declarada por el banco (no hay detector de ficción en
producción). Ninguna de las heurísticas de ranking o selección probadas se
activa. No se declaran ahorros de tokens, calidad del modelo ni mejora de
latencia a partir de este banco.

Pruebas deterministas: presupuesto por cada posición de un texto multibyte,
presión real en el ensamblado de Pi, aislamiento de proyecto, y conservación
de la recuperación por consulta. Pendientes a evaluar por separado: lectura
selectiva de hechos después de 500 caracteres y recuperación tras cierre
abrupto sin duplicar la memoria persistida ni permitir reanudar acciones.
