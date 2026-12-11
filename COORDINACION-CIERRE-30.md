# ASEN — Coordinación del cierre de 30 objetivos

Corte de referencia `96a672b3814652855f1801de34a43afdca075b67`, PR #192. Integración y operaciones de rama en serie; no se modifica `main`.

| Frente | Responsabilidad |
|---|---|
| A | R4: arnés Writer con primario local 429 y comprobación de recuperación. |
| B | R3: ciclo de corrección y separación de propuesta, plan aprobado y consentimiento Writer. |
| C | R5/R6: comparativa y compatibilidad Pi; diagnóstico y corrección de la admisión de la matriz. |
| D | Verificación de los 16 hilos CodeRabbit y regresiones defensivas. |
| E | Matriz, traspaso, evidencias y criterios de E4/F. |
| Integración | Reunir cambios sin colisiones y verificar CI, Release Gate y revisión independiente en el mismo SHA. |

Cadena verificada: #115 `ca0ff94` → base `3cc04a4`, #163 `39cbe31` → `ca0ff94`, #179 `30836b9` → `39cbe31`, #192 `96a672b` → `30836b9`. Cada PR admite fusión por separado según GitHub; no se ha verificado el resultado conjunto ni se solicita fusionar.

**E4:** misma tarea y fixture, rúbrica prefijada, versiones fijadas y tres repeticiones por variante. Registrar por ejecución resultado, fallo/omisión, latencia, tokens, calidad y coste observado o `unknown`. No inferir gratuidad por falta de medición.

**F:** auditoría automatizada independiente de SHA y artefactos, alcance, durabilidad e hilos abiertos; CodeRabbit constituye una evidencia separada. No equivale a auditoría, consentimiento ni aceptación humana. No cambiar las guardas `humanGrantVerified` / `humanAcceptanceVerified` para atribuir esos actos a una auditoría automatizada.

NVIDIA sólo mediante GitHub Secrets y sin gasto adicional acreditado. R18/R22/R23 no se repiten ni se amplía lo que cubren. E4/F siguen sin ejecutar; `globalFull:false`.

## Preparación paralela (sin mover el corte anterior)

- [Registro de evidencias 18+12](docs/registro-evidencias-30.md): conserva SHA, ejecución y alcance sin subir estados.
- R3: `src/review/fix-run-consent.ts` verifica una firma de planificación o de Writer contra el ámbito que conoce el anfitrión. Es un contrato aislado; no concede autoridad. Falta diario persistente, integración con el despacho canónico y ejecución real bajo el nuevo contrato.
- [R4 híbrido](docs/ensayo-r4-nvidia-preparacion.md): requisitos de pasarela y verificación de coste. No ejecutado.
- [Preparación offline R5/R6](docs/ensayos-r5-r6.md): plan y límites verificables sin enviar datos ni abrir credenciales. No constituye aceptación E4/F.

## Tanda de uso diario y evidencia · 11/12/2026

Integración en el PR #201, con base `d54e785ad631296eef7bab0b3337979f1eae222a`. No se usa ni modifica `main`.

| Línea | Resultado local de la tanda | Límite |
|---|---|---|
| Inicio | `/asen-help inicio` abre una página opaca en Grafito para una sesión nueva; prepara texto en el editor vacío sin enviarlo ni cambiar ajustes. | Un modelo seleccionado no acredita conexión. |
| Cuestionario | La selección múltiple en Pi 1.8/Grafito exige confirmar; Esc y timeout descartan las marcas. El recorrido RPC no cambia. | Elección única y respuesta libre mantienen su vista nativa. |
| Tareas | Motivos y dependientes observados, estados de revisión y cierres separados. | Dependencias no son subtareas; el almacén no acredita padre/hijo. |
| Instalación | Guía para añadir ASEN como paquete de Pi; vista local de consentimiento en español, programa y datos diferenciados, Cancelar con foco. | Aceptar no acredita la instalación. No se publica en npm. |
| R5/E4 | El comparador bloquea todas las repeticiones de un escenario si difieren fixture, oráculo o ambiente efectivo, aunque cada par coincida por separado. | Sólo clasifica recibos declarados, no autentica ni crea evidencias. |

Corte técnico local: 161 pruebas focales, tipado, pin de autoridad, ciclos y recorridos de Primer mensaje/Cuestionario en Pi 1.8 real en Linux, a 42 y 58 columnas y sin proveedores. Revisión automatizada separada de riesgos de instalación, inicio, Tareas, cuestionario y comparador. No equivale a auditoría humana ni cierra F.

La simulación E3 sobre el árbol base observó dos fallos y dos aprobaciones después de una corrección simulada, sin un Writer de modelo. El [E3 histórico](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/job/138789597796) sí probó dos modelos y una escritura en un caso controlado e informó coste no verificado; no se atribuye al candidato ni convierte una autorización de fixture en autorización real. Quedan el linaje por hallazgo en la ruta Todo, la pasarela R4 real y la admisión de la cuenta gratuita exacta, y los ensayos R5/R6 (60 ejecuciones comparativas como máximo y 12 celdas con modelo) y E4/F. Precios, máximos de solicitudes y tokens no acreditados quedan como desconocidos. `globalFull:false`.

La comparación externa de esta tanda está en el [estudio de compatibilidad y adaptación](docs/estudio-comparativo-y-propuesta-optima-sistemica.md).

## Lecturas en segundo plano y diagnóstico de Auto

- El Orquestador ya dispone de una oleada de hasta dos lecturas del plan cuyos prerrequisitos se cumplieron. El segundo cupo no admite Writer ni ejecuta una tercera lectura simultánea. No se modifica la preferencia del usuario, el despacho ni los límites.
- En `/asen-panel todos` el detalle indica cuántas tareas planificadas esperan la lectura activa observada y qué tarea está pendiente de una lectura; no infiere una espera a partir de otras sesiones o proyectos. No presenta el límite por fase como plazo total. Una lectura ejecutada que requiere revisión no pasa a Terminadas.
- Auto distingue entre falta de revisor, acción no confirmada, entrada no verificable, cancelación, cambio de contexto y fallo de revisión. No muestra argumentos ni el texto del revisor. La explicación no añade un diálogo de aprobación ni sustituye la revisión obligatoria. Se mantiene la confirmación canónica ya existente donde corresponda.
- El fallo de CI del corte `9a9bf05` se reprodujo en `audit-upstream-boundary`: una referencia comparativa estaba en el documento de coordinación. Se movió al estudio autorizado por la auditoría sin cambiar sus guardas. Resultados de otros controles del corte anterior no se transfieren al nuevo.

## Piloto del candidato `bc42ea2` · 11/12/2026

- [CI](https://github.com/asenbanskaliev/ASEN/actions/runs/48814132092), [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48814131739), [Pi 1.8](https://github.com/asenbanskaliev/ASEN/actions/runs/48814132164) y [R3 sin proveedores](https://github.com/asenbanskaliev/ASEN/actions/runs/48814131717) aprobados en `bc42ea2276c538a67c32de548c9e43e71b19d018`. El Gate pasó instalación real del paquete y reapertura de sesión en Linux, macOS y Windows. Sin fusión ni publicación de npm.
- Nueva evidencia R4 sin proveedor sobre su árbol exacto `b968ea4976eb3f8eab647d82d9c8b404d00ae63f` (commit local equivalente `fd08cdba`): Pi 1.8.0 Linux, un HTTP 429 local, cambio de modelo simulado con una confirmación, una escritura iniciada y completada, SHA-256 esperado y observado iguales, una única ruta modificada y origen intacto. Ocho contratos focales verdes. No se llamó a NVIDIA ni se presenta como recuperación con modelo real.
- El titular confirmó que la credencial existente de GitHub corresponde al nivel de prototipado gratuito, con cuota sin recargos, el 11/12/2026 a las 16:45 de Madrid. La declaración no se presenta como factura ni amplía la autorización. No habilita por sí sola el arnés de Writer híbrido: faltan la pasarela independiente y la autorización exacta del candidato y carril tras revisión.
- Piloto continuo: tres procesos Pi 1.8.0 reales en Linux a 105×32, tarball SHA-256 `7d1849f2b81fb9745f3dedfc40753908677442b73da7ba499796551f0f89f8c4` del árbol de `bc42ea2`. Se restauró el perfil guardado de forma explícita; el perfil temporal caducó al terminar el proceso. Una tarea planificada y otra cancelada conservaron eventos, estado y motivo; sin cambios en datos de ejemplo, conversación ni Git, y cero proveedores. Alta y cancelación usaron un adaptador de ensayo sobre manejadores empaquetados, no un recorrido conversacional natural. El borrador volvió al salir de Plan, pero no reapareció tras reiniciar Pi. Se observaron revisiones nuevas del contenedor de tareas sin eventos nuevos en cada cierre y reapertura.
- R3: el informe privado ya autorizado contiene huellas diferenciadas de los hallazgos originales y no las exporta a stdout ni a la notificación de Pi. El diario conserva su formato y el rechazo de rejuicio sin linaje probado. Sigue faltando atar la corrección por hallazgo y la segunda ronda de dos jueces al nuevo árbol.
- El smoke NVIDIA nuevo es sólo una consulta de control con un caso ficticio, sin herramientas, sin reintento y como máximo 64 tokens de salida. Requiere que el titular aplique la etiqueta `asen-nv-<SHA completo>` a la PR #201 después de que CI, Gate y Pi 1.8 del mismo SHA estén aprobados. No reutiliza etiquetas anteriores ni actúa al publicar un commit. Una respuesta HTTP y un resultado correcto acreditan la consulta, no una prueba con Pi Writer, factura, recuperación R4 ni aceptación integral.
- Recuperación Todo: se conserva el archivo transaccional de lotes terminales y el bloqueo de tareas propias que seguían ejecutándose. Si no hay cambios, ya no se reescribe el almacén activo. En el piloto repetido con el parche sobre la base, seis puntos de control tras cierres y arranques mantuvieron la misma revisión de contenedor (3→3), sin alterar eventos. La conservación del borrador tras cerrar Pi sigue fuera de este corte.
- El corte `1bb73b3` pasó Gate, Pi 1.8 y R3 sin proveedores, pero la [CI completa](https://github.com/asenbanskaliev/ASEN/actions/runs/48818617685/job/150101035731) quedó roja en el arranque de T11 con Pi 1.6 en Windows: el comparador base inició y la prueba con ASEN no alcanzó `session_start` en dos intentos; no hay mediciones de geometría. Se comprobó que la prueba compartía el lote concurrente ordinario y se movió al grupo Windows serial, sin omitirla ni ampliar plazos. La causa del arranque sigue sin confirmación y la consulta real continúa sin ejecutarse.
- El corte `4608cad` pasó Release Gate y Pi 1.8, pero [CI](https://github.com/asenbanskaliev/ASEN/actions/runs/48824388965) y R3 sin proveedores fallaron por TS7006 en la nueva comprobación de T11; la suite que debía ejecutar T11 no llegó a hacerlo. Por separado, [ECO-06 agotó 10 s en `git add` bajo Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48824388965/job/150121535515), al preparar un repositorio temporal. Los mismos archivos pasaron en el corte anterior. Se tipa el plan de pruebas y se aísla ECO-06 junto con las pruebas seriales de Windows. No se toca el límite ni el ensayo ECO-06; los 31 casos focales pasan en Linux, pero Windows debe confirmar ambos ensayos en el nuevo SHA. No se ha llamado a NVIDIA.

## Perfiles Pi: Orquestador y preparación de Velocidad

- Perfiles globales ofrece una ficha separada del Orquestador: ruta inicial guardada, modelo que Pi usa ahora, y alternativas propias o heredadas. La edición de alternativas usa el mismo almacén y controles que el acceso «Alternativas»; Guardar no aplica el perfil ni cambia el modelo en uso. La ficha no atribuye prioridad sobre rutas de proyecto o sesiones capturadas.
- La política de velocidad contrasta proveedor, API y destino oficial, además del identificador exacto. No aplica Fast por defecto, no transfiere un nivel a otro modelo y no altera el esfuerzo. Esta política todavía no está conectada a Perfiles ni al envío de los agentes; no hay conmutador visible, cambio de cuotas ni prueba de un proveedor real.
- Pi 1.8 real en Linux verificó navegación de la ficha a 160 y 42 columnas, lista heredada, apertura de las alternativas y cancelación sin cambios en perfiles o alternativas ni llamadas a modelos. El siguiente paso es guardar Velocidad por agente y enlazar su selección explícita al proceso Pi correspondiente sin extender autoridad.


## Evidencia exacta del PR #201 · `e4afc7e`

| Frente | Verificado en GitHub | Sigue abierto |
|---|---|---|
| CI y paquete | [CI completa](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958678) y [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958249) verdes. | Los carriles omitidos no se cuentan. |
| R4 | [Pi 1.8.0 y 44 casos](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958754): un 429 simulado, un cambio, una escritura acotada, árbol original intacto y cero peticiones reales. | NVIDIA real y el cierre completo con el comprobante del Writer. |
| R3 | [Anfitrión de evidencias sin proveedor](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958626) verde. | Ciclo desde el hallazgo hasta la corrección por un agente y dos revisiones de modelo independientes. |
| R5/R6 | [Matriz de anfitrión](docs/ensayos-r5-r6.md#corte-de-verificación-del-pr-201) completa en Pi 1.8 y Pi 1.6, por separado. | Comparativa, calidad y consumo real y celdas con proveedor; no se otorga aceptación a partir del preflight. |
| Instalación Windows | [Paquete T09](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958249/job/150226580919) pasó instalación firmada, actualización y vuelta atrás, copia SQLite, recuperación y desinstalación. El [shard Windows](https://github.com/asenbanskaliev/ASEN/actions/runs/48853958678/job/150226864686) ejecutó los casos de actualización, instalación y exclusión mutua observados; el alias físico 8.3 quedó omitido por el entorno. | El trabajo dedicado G08 se omitió; no repetir los casos cubiertos sólo para cambiar el nombre del trabajo. El alias 8.3 necesita un entorno que lo exponga. |

El intento previo `7115a53` quedó rojo por la instalación del entorno (versiones transitivas distintas de las fijadas); no llegó a ejecutar R4. La corrección reutilizó las versiones fijadas del repositorio. Estos resultados no se trasladan a otro SHA. Sin fusión ni aceptación integral: `globalFull:false`.

### Memoria Pi: deduplicación y resumen de sesión

El reporte de revisión señalaba que una nota duplicada podía incorporar al resumen de una sesión el identificador de otra. El productor actual usa escritura curada: con tema distinto rechaza el duplicado; con el mismo tema devuelve el identificador existente con `created:false`, sin incorporarlo a las notas guardadas de la segunda sesión. La regresión reproduce ambos casos y comprueba que una nota nueva de la segunda sesión sí entra en su resumen, sin mezclar notas ni perder procedencia. Es una prueba local con SQLite, no una revisión humana ni un cambio de almacenamiento.

### Controles del corte `3dac2c3c` (evidencia histórica del PR #201)

- [Paquete Windows T09](https://github.com/asenbanskaliev/ASEN/actions/runs/48858303780/job/150241998701): instalación firmada, actualización HTTPS y vuelta atrás, copia de SQLite con WAL activo, restauración, recuperación y desinstalación. El ensayo compara byte a byte los archivos sintéticos de datos, configuración y base SQLite antes y después de la vista previa y de la desinstalación parcial y completa. El trabajo G08 dedicado se omitió; no cubre el alias físico 8.3.
- Pi [1.8.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48858303900/job/150246279967) y [1.6.0](https://github.com/asenbanskaliev/ASEN/actions/runs/48858303747/job/150248509697): 12/12 celdas del anfitrión por versión, sin proveedores. Los dos informes dejan el objetivo 18 listo para auditoría independiente, no aceptado, y los objetivos 16 y 17 bloqueados.
- [R4 simulado](https://github.com/asenbanskaliev/ASEN/actions/runs/48858303756): 47 comprobaciones y una escritura nativa correlacionada en Pi 1.8.0. No acredita NVIDIA real. No se repiten estos ensayos sólo para renombrar controles ni se da por terminada la aceptación: `globalFull:false`.

### R3: conservar el ensayo inicial y separar la nueva revisión

El [recibo histórico R22](https://github.com/asenbanskaliev/ASEN/commit/6e8f9788ec043bae4aa088678f8fe4c1cd67138b) registra un desacuerdo de dos jueces en el candidato original, una autorización de evidencia consumida una sola vez y `manual-triage-required`. No hubo corrector, escritura ni aceptación. No se repite esa primera ronda ni se traslada su veredicto al candidato actual. Para acreditar el ciclo completo, son necesarios el hallazgo original con linaje comprobado, el plan y consentimiento Writer vigentes de la corrección, y dos juicios nuevos e independientes sobre el árbol resultante.

### Ensayos intermedios sin proveedor: comprobar antes del cierre

- R4 sintético: el resultado de herramienta de Pi ya no basta para continuar. Antes de emitir el cierre, el anfitrión coteja los dos eventos RPC, la atribución, los bytes, la ruta y el estado del origen. Una continuación duplicada invalida el turno incluso mientras espera ese comprobante. Se conserva la comprobación al final. No se habilita el proveedor real, ni se afirma que la atribución trascienda la ejecución.
- R3 de laboratorio: cada uno de los dos jueces simulados basa el veredicto en los bytes de `a.txt` que recibe. Se comprueba que cada juez vio una sola vez tanto el árbol defectuoso como el corregido, y que la diferencia entre ambos árboles se limita a ese archivo. No reutiliza ni sustituye el hallazgo de R22 y no acredita un corrector ni jueces reales.
