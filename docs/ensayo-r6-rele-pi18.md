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

## Preparación independiente del proveedor

El contrato `inspectR6Authorization` define las comprobaciones que necesitará un futuro lanzador confiable: PR #212 o #208, SHA exacto, etiqueta del propietario y primer intento, puertas CI y Release Gate, matriz simulada con pasos realmente completados, y un recibo externo de modalidad sin recargos de la cuenta (vigente durante 24 horas). El contrato devuelve siempre `authorizedToExecute:false`: los datos son una preparación, no la prueba de autenticidad del recibo económico. El futuro flujo real no existe ni recibe el secreto.

Límites: una solicitud por celda, cuatro por plataforma, doce en total, 512 tokens de salida por solicitud (6.144 para las doce), sólo el modelo y entrada fijos. Ninguna herramienta. No se repiten celdas fallidas sin nueva decisión.

En Linux se añade un anfitrión de ensayo **simulado**, separado mediante `setpriv` (uid/gid 65534, grupos eliminados, sin capacidades, no-new-privs), con proceso Pi sin variables de credenciales e IPC estricto. El anfitrión comprueba el recibo de una solicitud frente al observado del hijo. El ejecutable rechaza una clave NVIDIA en su entorno. No se ha implementado el equivalente para Windows ni macOS: ambos carriles deberán acreditar una identidad de sistema distinta, que no pueda leer el proceso del anfitrión con la clave; hasta entonces se mantienen bloqueados para proveedor real incluso con autorización.

El corte de Linux mantiene la copia del repositorio y el paquete bajo propietario root sin escritura de grupo/otros. El anfitrión verifica el hash del tarball protegido antes y después de cada celda. Un comprobador independiente sin privilegios observa el archivo del caso mediante apertura sin seguir enlaces, comprueba los bytes y las rutas, y verifica que el árbol Git siga limpio. El resultado del relé preserva el estado HTTP observado también cuando el cuerpo no puede leerse o es inválido, sin reintentar ni atribuir tokens desconocidos.

**Bloqueo de activación:** el anfitrión Linux sigue aceptando únicamente `--simulated`; no existe workflow real habilitado. Aunque se confirme la cuenta, todavía se necesita acreditar el aislamiento y vincular las observaciones del modo Pi a un verificador independiente para elevarlas a recibo real. Los recibos emitidos por el proceso de prueba siguen siendo observaciones del hijo, no una prueba independiente absoluta. No abrir el secreto por una etiqueta o un booleano declarativo.
