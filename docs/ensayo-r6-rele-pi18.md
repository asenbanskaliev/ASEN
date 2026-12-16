# R6: arnés de compatibilidad Pi 1.8.0 con respuesta simulada

La tarea de R6 es acreditar 12 celdas del mismo SHA: Linux, Windows y macOS, en TUI, RPC, JSON y print. Este arnés ejecuta el paquete ASEN del candidato mediante Pi 1.8.0, fijado por el lock de referencia. Separa la observación de interfaz anfitriona de la consulta de proveedor.

**El flujo automático no usa NVIDIA ni secretos.** El relé escucha solamente en loopback y exige una petición de lectura por celda con el caso y modelo fijos. Contesta en formato SSE. Es una respuesta sintética; no demuestra consumo externo ni acredita las doce celdas R6 con proveedor. Para cada celda hay un directorio de sesión y repositorio de prueba independientes. El oráculo requiere salida exacta, un inicio y final, modelo confirmado, cero herramientas, cierre natural y árbol limpio. TUI requiere envío mediante teclado y salida en pantalla; RPC respuesta correlacionada y estado en reposo; JSON evento estructurado de final; print salida final. Un fallo detiene las siguientes celdas de la plataforma, con evidencia parcial.

El recibo conserva hashes, contadores y condición de salida. No guarda contexto, texto de modelo, sesiones ni cabeceras. El informe agregado exige doce celdas únicas de los tres sistemas, un SHA exacto y el mismo paquete dentro de cada plataforma. No convierte simulación en aceptación y mantiene `realProviderRequests:0`, `providerAccepted:false` y `globalFull:false`.

Existe un transporte NVIDIA acotado y probado con inyección: un único POST HTTPS por instancia, destino/cuerpo fijos, máximo 512 tokens de salida, respuesta acotada, sin reintentos ni redirecciones. No se conecta al flujo automático. Antes de ejecutar la matriz real se debe:
- Verificar la modalidad de la clave y ausencia de recargos, o disponer de un límite económico autorizado; la declaración pública de prototipado no acredita la cuenta.
- Separar la identidad del proceso con la credencial del proceso de Pi en los tres sistemas; no basta con filtrar variables si comparten identidad.
- Autorizar el SHA exacto con un máximo de doce solicitudes, una por celda; no activar versiones opcionales.
- Obtener revisión independiente de esos controles y verificar las puertas del SHA. Conservar resultados reales por separado.

No se alteran las puertas existentes ni el plan conjunto R5/R6.
