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

## Búsqueda explícita de un dato tardío

`node --import tsx scripts/bench-memory-search-excerpts.mts` compara la vista
anterior y la centrada en el mismo índice. 15 escenarios por escala (1.000 y
10.000 registros de ruido de otro proyecto, más 15 notas objetivo), con
acentos, CJK, términos frecuentes y términos excepcionalmente largos.
La consulta, orden, IDs y máximo de 300 caracteres por recuerdo no cambian.
Se modifica sólo `/asen-memory search` y la búsqueda explícita del agente,
no la inyección automática. Los fragmentos nuevos de notas con señales de
credenciales o controles de terminal se descartan; el filtro es conservador
y no equivale a certificar que una nota no contiene datos sensibles.

| Escala | Datos visibles, base → candidata | Bytes de vistas | p95 local, base → candidata |
|---|---:|---:|---:|
| 1.000 | 5/15 → 13/15 | 4.623 → 3.361 | 0,71 → 0,75 ms |
| 10.000 | 5/15 → 13/15 | 4.623 → 3.361 | 0,65 → 0,75 ms |

El aumento de p95 se acepta sólo en la búsqueda explícita. Los dos
fragmentos de prueba con un término excepcionalmente largo excedían la
cota y mantienen la vista anterior. Se comprueba que las notas breves no
cambian, los resultados siguen aislados y una nota borrada no vuelve.

## Cierre de sesión y recuperación

La prueba con dos conexiones SQLite reprodujo que un cierre normal escribía
un resumen a partir de copias antiguas en RAM: reaparecían texto borrado
(suave y duro) y la versión anterior de un tópico revisado por otra sesión.
Ahora el cierre vuelve a leer sólo IDs elaborados en esa apertura, vigentes,
del mismo proyecto y sesión, en ámbito de proyecto y del guardado de Pi.
Lectura, cierre y escritura del resumen ocurren en una transacción. Se
descartan las notas con señales de credenciales adquiridas tras el guardado.
La repetición de cierre no vuelve a crear un resumen.

En el banco con proceso terminado abruptamente y otra sesión todavía viva,
ambas figuraban como vivas en SQLite. El estado no basta para decidir qué
sesión se cayó. No se cierra ni reanuda automáticamente ninguna sesión ni se
duplica la persistencia para guardar un checkpoint. El nuevo cierre no
modifica resúmenes históricos: si se creó un resumen antes de que su tópico
se transfiriera a otra sesión, un borrado posterior todavía puede dejar copia
en ese resumen anterior. Es un caso distinto, reproducido, pendiente de
trazabilidad de origen; no se propone borrar resúmenes en masa.

## Lectura progresiva e historial

Pi ofrece `/asen-memory read <id> [cursor]`, la herramienta de sólo lectura
`asen_memory_read` y la ruta **Datos → Memoria → Buscar recuerdos → Abrir** en
Nocturno a pantalla completa. El cuerpo se entrega de uno en uno, en páginas
UTF-8 de hasta 2.048 bytes. Cambiar el contenido invalida el cursor; un borrado o
cambio de ámbito nunca se suple con una copia anterior. Un ID no autoriza leer
otro proyecto. Quedan fuera las notas con ámbito sin demostrar, marcas privadas
o señales de credenciales. Se muestran sólo vínculos registrados entre extremos
vigentes; ninguna nota, versión o relación concede permisos.

`/asen-memory history <AAAA-MM-DD>` enumera títulos e ID anteriores a la
fecha (UTC) del proyecto, sin leer los cuerpos. Es un índice, no un historial
de versiones. Si devuelve continuación, incluye el comando para abrir otra
página. No cambia lo que se incluye automáticamente en cada mensaje.

Banco `node --import tsx scripts/bench-memory-progressive-read.mts`. En 12
consultas con 1.000 y con 10.000 notas de ruido del mismo proyecto, los
extractos solos mostraron 0/12 hechos tardíos; abrir sólo la ficha elegida
mostró 12/12. Se emitieron 50.800 bytes entre extractos y cuerpo elegido
frente a 148.500 bytes abriendo cinco cuerpos completos (~66% menos, sin
contar envoltura). El p95 de lectura progresiva fue 1,60 y 1,91 ms, frente
a 1,24 y 1,45 ms de sólo extractos. Es rendimiento local con datos
sintéticos, no tokens ni calidad de un modelo.

## Resúmenes derivados y compactación

SQLite registra los recuerdos exactos de los nuevos resúmenes derivados.
Si una nota cambia materialmente, se transfiere o se borra, la transacción
invalida ese resumen: no modifica los recuerdos restantes ni reescribe
resúmenes históricos sin procedencia. En el ensayo comparativo, la base
conservó las 110 copias obsoletas y la candidata ninguna. Las copias nuevas
con trazabilidad usan carga de memoria v2; las que no la contienen conservan
v1. Las versiones anteriores no deben importar una copia v2 sin procedencia.

El [banco de compactación nativa](memoria-pi-compactacion-nativa.md) verifica
dos sesiones intercaladas, reapertura del archivo exacto y ausencia de
duplicados incluso al perder el acuse después de persistir. No se archiva
otra vez el resumen de Pi: puede contener texto del usuario que no se
autorizó trasladar a SQLite. Un fallo antes de persistir conserva el límite
preexistente; no se reanuda ningún trabajo por recordar contexto.
