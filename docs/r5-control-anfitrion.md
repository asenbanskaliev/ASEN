# R5: control previo a la ejecución del anfitrión

Este módulo prepara el carril de comparación de rendimiento, calidad y consumo. **No ejecuta Pi, no realiza llamadas al proveedor y no acredita R5.** Usa el plan existente de 60 sesiones, con 30 por serie y Pi 1.2.0 exacto. No modifica R6 ni reusa los recibos de P16.

## Contrato del anfitrión

`createR5Ledger` (en `scripts/r5-e4-ledger.mjs`) controla el orden de las 60 sesiones y mantiene un registro de intentos en memoria. Una serie interrumpida no vuelve a ejecutarse y no impide conservar el resultado de la otra serie. El anfitrión puede consultar `next()`, abrir la ejecución y acreditar el contexto observado (commit, versión de Pi, variante efectiva, modelo y sesión nuevos). Antes de enviar una petición debe reservarla con sus cotas de entrada y salida y su digest; una solicitud reservada cuenta aunque se pierda su respuesta. Una reserva pendiente, duplicada, fuera de hora o que exceda sus límites bloquea la serie.

La respuesta debe corresponder a la reserva exacta y declarar HTTP 200, el modelo esperado, un digest nuevo y el uso de entrada/salida/total dentro de las cotas previstas. El cierre requiere el resultado del oráculo independiente y un digest de evidencia distinto; también exige la terminación esperada en cada ensayo de resiliencia. Un cierre parcial no constituye aceptación. No se retienen cuerpos, claves, prompts ni identificadores de sesión en claro.

La salida representa únicamente el estado del registro. El módulo **no verifica la autenticidad** de las observaciones que le entrega su anfitrión ni impone el aislamiento al proceso que las produce. El digest debe referirse al recibo completo real, no a una etiqueta fabricada. El sello de la sesión es una huella, no una prueba de que la sesión ocurrió. El oráculo sigue siendo externo.

## Límites y trabajo antes del consumo

- Máximo 32 solicitudes por sesión, 262.144 tokens de entrada y 32.768 de salida por solicitud, y ocho minutos por sesión. Son cotas técnicas máximas; fijar límites inferiores aprobados para la ejecución real.
- El tiempo se valida en cada transición. El futuro adaptador debe imponer además plazo de cancelación en el transporte y proceso, sin que estos puedan seguir consumiendo tras vencer el plazo.
- Un adaptador único del anfitrión debe impedir rutas de red alternativas, verificar el recuento o cota de tokens **antes** del envío, aplicar `max_tokens` en la petición real, identificar el modelo y conservar el uso recibido. El registro no verifica esos hechos por sí solo.
- La recuperación durable del registro ante caída del anfitrión y su coordinación con la evidencia de reinicio de Pi aún no están implementadas. Nunca relanzar un lote basándose en este estado en memoria después de una caída.
- Los límites no representan una tarifa ni una autorización. Se conserva `pricingVerified:false`, `authorizedToExecute:false`, `providerAuthenticated:false` y `globalFull:false`. No consumir NVIDIA sin verificar modalidad sin recargo o un presupuesto específico aceptado por el titular.

La ejecución real sigue pendiente de enlazar el adaptador aislado con la extensión efectiva de ASEN y de la referencia fijada, materializar los cinco escenarios, producir los recibos independientes y verificar la modalidad económica. La prueba offline recorre el plan completo con observaciones preparadas y verifica negativos, no genera evidencia de modelos.

```bash
node --test tests/r5-e4-ledger.test.mjs
```

## Primera conexión nativa sin modelos externos

El banco de investigación usa los cuatro archivos reales de un proyecto desechable y el ejecutor RPC histórico P16 como patrón. Carga la extensión ASEN empaquetada con Pi 1.2.0 instalado desde el cierre de dependencias fijado. El transporte únicamente devuelve dos respuestas preparadas por el servidor loopback (cuatro lecturas nativas y el diagnóstico). Las comprobaciones de disco, eventos nativos y respuesta son independientes del texto preparado; el corredor conserva un intento y un resultado por variante con publicación create-only, y rehúsa reutilizar el directorio de evidencia. No afirma durabilidad frente a pérdida eléctrica.

La variante solicitada se fija por proceso, pero la efectiva se lee de una observación opcional emitida por la extensión real tras capturar la selección y registrar sus componentes. El puente de prueba sólo guarda ese valor cerrado, sin alterar la selección ni otros permisos. Una discrepancia o una observación ausente bloquean el resultado. No se acreditan modelos, tiempo comparativo del proveedor, coste, ni equivalencia con la referencia externa fijada. El banco nativo sólo ejecuta el escenario de investigación y no se incorpora al informe E4. Se requiere completar el resto del lanzador y demostrar el régimen económico para cambiar el transporte local por uno real.
