# Estabilidad y recursos del proceso Pi

Base de contraste: `fa1e382338e393be19f816c49d217d9363483c78`. Pruebas sin proveedores ni credenciales.

## Estabilidad

- **Texto RPC:** el proceso de prueba partió caracteres UTF-8 de 2, 3 y 4 bytes en escrituras sucesivas. El receptor anterior devolvió texto con caracteres de sustitución. El receptor corregido conserva el texto, con CRLF y sin capturar como evento la última fila sin LF. Se contabilizan bytes originales tanto en el flujo total como en el residuo; no se cambia el límite de salida retenida, ni se redefine la cota residual como límite por cada línea completa. stderr, permisos, autoridad y liquidación no cambian.
- **Verificación:** la guía ordenaba ejecutar pruebas incluso en la ruta delegada, que puede no tener herramientas. La nueva regla exige pruebas del candidato exacto, permite sólo a la vía local directa ya autorizada ejecutar comprobaciones faltantes y exige una repetición GREEN TDD diferenciada; si el delegado no la puede comprobar, no da TDD por verificado. La prueba es de coherencia del texto, no de conducta de un modelo.
- **T11 Windows:** el mismo ensayo real con Pi 1.6 [pasó posteriormente](https://github.com/asenbanskaliev/ASEN/actions/runs/48661117243/job/149561981688) sin ningún cambio en T11. No se conoce por qué la ejecución anterior no llegó al arranque; el PASS no demuestra que la intermitencia haya desaparecido.

## Banco de recursos Linux

```sh
PI_OFFLINE=1 node --import tsx --test scripts/bench-pi-process-tree.mts
```

Corredor ASEN real y fixture RPC sintético. Cada solicitud usa dos procesos Node de prueba; no son dos agentes Pi. Siete repeticiones por combinación de concurrencia (1/2/4) y terminación (normal/cancelada), órdenes alternos, 42 lotes. La cancelación espera observar el despacho de todas las solicitudes del lote. Muestreo de los PID conocidos en `/proc`, separado del tiempo CPU del padre. Cifras orientativas del host Linux con Node 24.24.0, no requisitos de rendimiento.

| Solicitudes | RSS pico simultáneo, mediana | CPU padre, mediana | CPU descendiente observada, mediana | Tiempo de lote, mediana |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 147 MiB | 14,1 ms | ≥190 ms | 425 ms |
| 2 | 206 MiB | 16,0 ms | ≥370 ms | 431 ms |
| 4 | 333 MiB | 24,5 ms | ≥760 ms | 460 ms |

Corridas normales de referencia. Los RSS sumados pueden contar páginas compartidas y no son memoria exclusiva; el CPU descendiente es una cota observada por muestreo y omite actividad posterior a la última lectura. El CPU del padre incluye el muestreo. Con cancelación, del pedido de aborto a la entrega del resultado: medianas 2,1/5,3/5,6 ms por 1/2/4, máximo observado 13,5 ms. Ninguno de los PID observados quedó activo en la comprobación 40 ms después de finalizar, en 42/42 lotes. No cubre procesos ajenos a la jerarquía del fixture, Windows/macOS ni cargas de proveedores.

**Decisión:** conservar el límite de concurrencia. Correr lotes de distinto tamaño no demuestra que cambiar la concurrencia mejore una carga fija; tampoco hay medidas de Pi real con proveedores. El banco instala una línea de base diagnóstica, no un presupuesto automático.

## Carga fija: cuatro solicitudes, distintos cupos

```sh
ASEN_BENCH_FIXED=1 PI_OFFLINE=1 node --import tsx --test scripts/bench-pi-process-tree.mts
```

Mismo corredor y fixture, con cuatro solicitudes y la misma salida esperada en cada lote. Seis pares usando todas las permutaciones de los tres cupos: **18 lotes, 72 respuestas íntegras con su ID y sin procesos activos observados tras el cierre**. Cada plaza toma la siguiente solicitud al terminar la anterior.

| Cupo | Tiempo total mediano (rango) | RSS pico mediano (rango) |
| ---: | ---: | ---: |
| 1 | 1.713 ms (1.617–1.778) | 141 MiB (136–151) |
| 2 | 835 ms (818–901) | 204 MiB (198–213) |
| 4 | 460 ms (442–489) | 326 MiB (324–337) |

Aquí, de 2 a 4 baja el tiempo un 45 % y aumenta el pico agregado unos 122 MiB. No mide calidad, coste de modelos ni el comportamiento de un agente que realiza el mismo trabajo en línea; la alternativa acelerada usa más memoria y no domina a la otra. **No cambiar cupos ni la política de delegación** con estos datos.
