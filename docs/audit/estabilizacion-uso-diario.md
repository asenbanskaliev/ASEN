# Estabilización para uso diario

## 1. Recuperación del diario de agentes

Se reprodujeron dos defectos sin llamar a modelos: abrir un diario activo sin cambios publicaba otra revisión; un reloj atrasado respecto a la última transición hacía fallar la reapertura tras una caída. El primero se mide comparando los bytes tras dos aperturas concurrentes; el segundo, usando un proceso de prueba que termina y reabriendo dos veces con una hora anterior.

La recuperación conserva ahora la última fecha conocida cuando el reloj retrocede (no afirma conocer la hora de la caída). Una reapertura que no cambia un diario existente no lo vuelve a publicar. Se conservan el bloqueo entre procesos, los recibos firmados y los permisos. Una tarea interrumpida no se marca como completada ni se relanza automáticamente.

**Riesgo pendiente:** un PID reciclado puede parecer el dueño anterior. No conviene convertir un proceso no verificable en muerto, ni modificar solicitudes históricas firmadas. Antes de implantar una identidad persistente hay que demostrar coexistencia y reversión con el lector antiguo, y que dos entornos no invalidan un dueño vivo. Los casos existentes de silencio RPC y corte antes del recibo no sustituyen esa prueba.

## 2. Línea base de recursos

Candidato medido: `81c3038dd9d14dc4809e4e1682075b625db05fef`. Linux, `ASEN_BENCH_FIXED=1 node --import tsx --test scripts/bench-pi-process-tree.mts`. Runner de ASEN y subprocesos reales con protocolo y trabajo sintéticos: seis órdenes permutados, cuatro tareas por lote, 18 lotes y 72 respuestas contrastadas. Sin proveedor.

| Concurrencia | Mediana por lote | Mediana de RAM pico agregada | CPU combinada estimada |
|---:|---:|---:|---:|
| 1 | 1.699 ms | 147 MiB | 810 ms |
| 2 | 835 ms | 210 MiB | 763 ms |
| 4 | 471 ms | 330 MiB | 874 ms |

El muestreo de Linux cada ~12 ms da una cota inferior de CPU de hijos y puede perder picos. RSS suma páginas compartidas más de una vez. No hubo hijos vivos observados después del cierre en estos lotes. Seis muestras no acreditan p95. Dos en paralelo es la mejor relación tiempo/RAM en este banco concreto; no se cambia el límite por defecto sin medir un turno real de Pi y tareas representativas. Comparar futuras variantes con el mismo volumen, resultados y condiciones de cancelación, no sólo por velocidad.

## 3. Instalación, actualización y reversión

[Release Gate del candidato medido](https://github.com/asenbanskaliev/ASEN/actions/runs/48755078713): confirmados los logs T09 de Linux, macOS y Windows. Instalación firmada, actualización por HTTPS de bucle local, reversión a la versión inicial, conservación de datos, copia SQLite activa en WAL, recuperación de creación de configuración interrumpida y desinstalación. Usa ancla efímera y una segunda versión de laboratorio derivada del paquete; no acredita migración entre dos distribuciones históricas. El job G08 específico de actualización Windows quedó omitido y no sustituye ni invalida T09.

Para completar la experiencia de uso diario falta probar un recorrido continuo de perfil → tarea → cancelación → reapertura. Para la aceptación con modelos faltan los recibos del flujo y la revisión independiente del candidato exacto. No se declaran como completados mediante el simulacro ni se modifica `globalFull:false`.
