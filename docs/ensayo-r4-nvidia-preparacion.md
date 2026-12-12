# R4 híbrido: preparación de un Writer con alternativa NVIDIA

**Estado: preparado para revisión de diseño; no autorizado para ejecutar.** Este documento no es una autorización, no cambia permisos, no añade un workflow y no activa etiquetas o secretos.

## Evidencia registrada y qué falta

| Evidencia | Resultado acreditado | No acredita |
| --- | --- | --- |
| [PR #161, CI 46076256326](https://github.com/asenbanskaliev/ASEN/actions/runs/46076256326/job/140764643437), SHA `6a75f8ef24bfaab941f25e8e749d7a57512aac83` | El job 09 controlado pasó con HTTP 429 **sintético** del primario y una respuesta real de Nano Omni. Pasarela restringida; Pi en modo de solo lectura y sin clave real. | Escritura de un Writer, 429 de NVIDIA, permiso reutilizable o evidencia del nuevo SHA. |
| [PR #193, R4 sin modelos en Actions 48161882700](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700/job/147816295022), SHA `452f0a0bdd52fd3df95123738967aa1ea2a187c9` | El flujo pasó en Pi nativo con HTTP 429 **sintético**, alternativa sintética y contrato de una escritura exacta en worktree aislado. | Inferencia NVIDIA, facturación de la clave o cierre de la revisión del candidato que se ejecutará. |

El nuevo ensayo deberá acreditar **429 sintético del primario + alternativa NVIDIA real + un Writer restringido** en un mismo candidato. No provocará ni afirmará un 429 real de NVIDIA; si NVIDIA devuelve uno incidentalmente, se registra el fallo y se detiene el ensayo. No se repiten #161 ni #193 para sumar evidencia histórica.

## Modelo, ruta y coste de la cuenta

- Primario local `asen-r4-fixture/primary`, en loopback (`127.0.0.1`), respondido únicamente tras confirmar la selección efectiva de Pi. Cero peticiones al proveedor para el primario.
- Alternativa única: [NVIDIA Nemotron 3 Nano Omni](https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning), ID exacto `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, única ruta pública de salida `POST https://integrate.api.nvidia.com/v1/chat/completions`, HTTPS y sin redirecciones. NVIDIA anuncia disponibilidad en su endpoint gratuito y soporte de llamadas a funciones. No se permite endpoint de partner, redirección, Qwen, OAuth ni sustitución automática de modelo.
- La ficha y [FAQ de NVIDIA](https://docs.api.nvidia.com/nim/docs/product) prueban que existe un nivel gratuito de prototipado, **no** que el secreto actual esté vinculado a ese nivel. Antes de abrirlo, el titular o administrador debe verificar en la cuenta a la que pertenece que la clave existente corresponde al servicio gratuito, hay cuota suficiente y no hay conversión, sobrecargo ni facturación asociada a esta ruta. Registrar verificador, fecha, plan/proyecto no sensible y el resultado `zero-incremental-charge-verified` o `unknown`, sin guardar la clave ni capturas con datos de cuenta sensibles. Si no puede demostrarse la correspondencia, **no iniciar**; ni el catálogo público ni el éxito histórico la sustituyen.
- Para GitHub Actions, comprobar que el repositorio sigue público y usar solo un runner hospedado estándar (por ejemplo `ubuntu-24.04`); [GitHub no cobra cómputo estándar en repositorios públicos](https://docs.github.com/en/actions/concepts/billing-and-usage). Separar cómputo de [facturación de almacenamiento](https://docs.github.com/en/billing/concepts/product-billing/github-actions); guardar solo un recibo acotado y con retención mínima dentro de la cuota verificada. Si no puede confirmarse cuota, no producir almacenamiento adicional y usar el resumen privado apropiado para el recibo saneado. En la evidencia, distinguir precio, consumo observado y coste incremental de la factura; una respuesta API no es un recibo de facturación.

## Condiciones antes de solicitar una ejecución

1. **Fijar el candidato final**: SHA de 40 caracteres, PR/branch de origen del mismo repositorio, árbol y dependencias fijadas. Validar CI completa, Release Gate, pruebas negativas de la pasarela y flujo R4 sin proveedor para ese SHA, más un recibo de revisión independiente de ASEN, verificable para ese mismo contenido y sin hallazgos bloqueantes, incluido el punto de entrada que pudiera acceder al secreto. CodeRabbit sólo aporta una observación complementaria; no se sustituye el recibo por su aprobación ni por una revisión de autor. Si se mueve el HEAD, cambia el flujo o falta evidencia, el permiso previo no aplica. Confirmar el SHA en el evento, API de GitHub y `git rev-parse HEAD` antes de abrir secretos.
2. **Autorización externa separada**: aprobación explícita y verificable del propietario, otorgada **después** de revisar ese candidato, para el SHA, este ensayo, endpoint/modelo exactos, un intento, límite de solicitudes/tokens y gasto incremental cero. El proceso con acceso a la clave no puede crear esa autorización. Preferir un entorno protegido ya configurado con revisión ajena al ejecutor y sin autoaprobación; si no existe un control externo aplicable con los permisos actuales, mantener bloqueado. `ASEN_R4_NVIDIA_APPROVED_SHA`, un comentario de bot, una etiqueta por sí sola o leer esta página nunca constituyen autorización. La autorización del #161 fue de un solo uso y no se hereda.
3. **Reserva duradera**: correlacionar el identificador de autorización con SHA, modelo y caso, permitir solo `github.run_attempt == 1` y reservar una sola ejecución de forma atómica **antes** de hacer accesible la clave. Los grupos de concurrencia no sustituyen una reserva durable frente a dos disparos sucesivos. Abortado, incierto o agotado cuenta como intento consumido. No volver a etiquetar, ejecutar ni reintentar automáticamente.
4. **Pasarela y límites**: en el SHA simulado de #193, el flag `--live-nvidia` tenía una comprobación de entorno, pero podía entregar la credencial al hijo sin acreditar el límite HTTP. El parche de preparación deshabilita el flag antes de consultar el entorno; no se reactivará sin una pasarela independiente. Adaptar el patrón del #161: gateway privado con clave efímera local para Pi y clave real solo en el paso de salida, contexto comprobado y limitado a datos de prueba sintéticos, modelo y destino fijos, sin redirección ni fallback terciario. Un único intento end-to-end con **hasta dos solicitudes planificadas**: una para que NVIDIA emita la llamada `write` y, si el protocolo lo requiere, una sola continuación para el mensaje final tras el resultado de la herramienta. La continuación no es reintento; debe presupuestarse y autorizarse. Reservar cada solicitud antes del envío, rechazar duplicados y acotar tokens, cuerpo, duración y bytes de respuesta; no asumir que el límite local de tiempo acota el consumo. Si la autorización se limita a una solicitud, un cierre sintético podrá demostrar autoría real del único tool call pero se etiquetará **cierre sintético**, no turno íntegramente real.
5. **Herramientas y datos**: preservar la autoridad del Dispatcher, la atestación nativa del modelo, el archivo permitido `r4-model-fallback.txt`, el contenido sintético exacto, y la ausencia de shell y Git de escritura. No reenviar archivos del repositorio, trazas, variables, secretos, mensajes no sintéticos ni resultados de herramientas fuera del contrato de prueba. Verificar rechazo sin autorización, SHA, modelo o contexto válidos; ante 429/5xx, timeout, respuesta ambigua, cuota agotada o intento de segundo `write`, detenerse sin reintentar.

El job histórico de autorización T06 para la PR #161 conserva sus guardas. No se reutiliza para el nuevo ensayo ni se deshabilita su revisión al preparar este candidato. Si el recibo de ASEN no puede ser validado por una puerta independiente del ejecutor, el ensayo nuevo sigue bloqueado.

## Recibo de aceptación

Guardar el identificador de autorización (no su material secreto), SHA de ejecución, enlaces a Actions y revisión, modos `primary: synthetic-http-429` y `alternative: nvidia-live`, estado del control de cargo, huella del alcance generado y:

- Identidad efectiva del primario confirmada antes del 429 emitido por loopback; recuento 429 local = 1; salida hacia NVIDIA del primario = 0.
- `rate_limit` de la política compartida, `shouldFallback = true`, un consentimiento y un cambio confirmado al ID NVIDIA fijado, con la última identidad efectiva atestada desde Pi. Registrar contadores separados de llamadas reales y respuestas exitosas del proveedor, y uso de tokens solo cuando el proveedor lo devuelva.
- Una petición `write` observada después del cambio, una terminación exitosa de herramienta, coincidencia SHA-256 de los bytes y una única ruta modificada. Verificar HEAD y estado del repositorio origen antes/después, y preservar el resultado aunque falle la limpieza.
- Enlazar la evidencia previa sin mover su SHA; registrar `not-run`, fallo (con fase y motivo) o `PASS` solo por observación, en lugar de rellenar huecos. Una prueba exitosa no modifica `globalFull:false` ni autoriza integrar en `main`.

**Siguiente control, no ejecución:** revisar la futura pasarela acotada y verificar la procedencia gratuita de la clave y la puerta externa. El PASS sintético de #193 permite preparar este corte, no activarlo.

## Comprobación del candidato en PR #201

- [Consulta NVIDIA real de solo lectura](https://github.com/asenbanskaliev/ASEN/actions/runs/48838178542), SHA `3f752ad3de5ae3e6e1bfd964c7e8f0ccb3456fb7`: una solicitud, HTTP 200, modelo Nemotron Lightning confirmado y respuesta esperada, 65 tokens totales y 398 ms medidos por el workflow. Sin Pi, Writer, reintentos ni verificación de facturación por parte del workflow. Se consumió una solicitud del mínimo de dos que confirmó el titular. Queda acreditada al menos una, no dos para el R4 íntegro. No repetir el smoke para acreditar R4.
- El carril de R4 sintético se admite para PR #201 en su rama y base exactas, sobre el SHA del evento. Publica únicamente un recibo acotado y falla si faltan evidencias, hay escritura duplicada o no se acredita la limpieza. No sube el informe bruto del PR #201 ni accede a secretos. Mantiene separado lo simulado de una consulta real.
- Sigue deshabilitado el camino `--live-nvidia`. El próximo cambio debe separar la pasarela del proceso candidato, verificar la reserva de un solo uso y aprobar el candidato exacto desde el control externo sin reutilizar la etiqueta del smoke.

## Contrato de la futura pasarela, todavía sin transporte

La solicitud inicial se construye con el archivo y marcador ficticios fijados, no copiando el historial, el prompt de Pi ni el contexto del repositorio. La continuación reconstruye el diálogo mínimo y un resultado sintético; sólo se prepara si el recibo de escritura observado coincide con el identificador de herramienta, los bytes y la única ruta esperada. Este contrato necesita que un verificador independiente obtenga ese recibo del Writer; un objeto entregado por Pi no constituye por sí solo evidencia ni autorización. La compatibilidad del cuerpo con NVIDIA se verificará únicamente en el ensayo real autorizado.

Separar la aprobación de la ejecución: primero se crea una ejecución sin secretos; después el titular autoriza su ID concreto, candidato, modelo, límite, fecha de caducidad y propósito mediante un control externo comprobable. Vincular una aprobación a un único ID y al intento 1 impide reutilizarla en otro ID o en un rerun, pero no sustituye una reserva atómica cuando se requiera impedir dos aprobaciones distintas del mismo candidato. No se ha comprobado que exista un entorno protegido aplicable. La etiqueta del smoke y su historial no conceden autoridad de Writer ni sirven como reserva. Sin control independiente no se habilita el transporte.

La [referencia del endpoint alojado para Nano Omni](https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning/apireference) documenta el límite `max_tokens` y `reasoning_budget`; el fixture los fija en 128 y 0 respectivamente. No presupone compatibilidad de opciones de otros modelos: el intercambio de herramientas de dos fases sigue sin verificación contra el endpoint alojado.

El ensayo de composición local reserva una propuesta y, como máximo, un cierre. El cierre exige la misma llamada de herramienta que devolvió la respuesta analizada y un único comprobante de escritura con ámbito y bytes exactos. Duplicados, tickets ajenos, respuesta tardía, cancelación o respuesta ambigua cierran la secuencia sin repetir. Esto no autentica datos del anfitrión, no persiste entre procesos ni acredita envío a NVIDIA. El futuro anfitrión tiene que obtener su propio comprobante, ligarlo al candidato, tarea, sesión y worktree, y comprobar que la escritura ocurrió tras el cambio y no modificó el origen.


### Comprobación adicional del ensayo en bucle local

El ensayo sintético sólo cierra si ve un único resultado de herramienta con el identificador aleatorio que ofreció. Al terminar el turno, el anfitrión coteja el mismo identificador y PID en los eventos RPC de inicio y fin, posteriores al cambio aprobado. Verifica además exactamente una atribución de creación en el diario de autoridad, con agente, sesión, ruta y árbol de trabajo esperados, y los bytes crudos de la única ruta modificada. El recibo público comunica únicamente que la correlación pasó, sin exponer los identificadores.

El diario no conserva el identificador de herramienta: el cruce del anfitrión no es un enlace durable del identificador ni autoriza un envío al proveedor. Esta prueba no modifica la autoridad del Writer, no abre credenciales y no habilita NVIDIA real.

### Puente comprobado en laboratorio, sin proveedor

El servidor local usa el mismo contrato de propuesta y cierre, con ruta y bytes fijos. El anfitrión reserva la continuación sólo con su propio comprobante estructurado (ID cotejado con los dos eventos RPC, contadores, única ruta y SHA-256 medido). El cuerpo de Pi no se copia al intercambio ni acredita la escritura. Un comprobante con otro ID, otra ruta o bytes distintos no reserva la segunda fase. El recibo de CI fija además el SHA-256 de los bytes del caso, no sólo que dos huellas declaradas coincidan, y distingue este contrato simulado de una consulta real.

El puente utiliza dos respuestas ficticias, no transporte externo. Sigue sin validar la respuesta de NVIDIA alojada, sin reserva entre ejecuciones distintas de GitHub y sin ancla de autorización para acceso al secreto. No se habilita `--live-nvidia`.

### Alternativa al entorno protegido: permiso firmado por ejecución

La comprobación del permiso acepta únicamente una firma Ed25519 de una clave pública fijada por el anfitrión fuera del candidato. El cuerpo canónico identifica la PR, el árbol, el SHA del candidato y del lanzador, el ID de GitHub Actions y su primer intento, un nonce y una ventana máxima de diez minutos. También fija la huella del caso, el destino, el modelo, un máximo de dos solicitudes y 128 tokens de salida por solicitud, y gasto adicional cero. Los tests del carril sin proveedor generan sus propias claves efímeras; no representan una firma del titular.

La validación de la firma no verifica facturación, no reserva consumo y no abre el secreto. Faltan una clave pública independiente comprobada, el enlace entre run real y verificador confiable, y una reserva que no pueda repetirse entre runners. No hay un documento real que firmar en este estado.

### Transporte común con el patrón T06

El puente consume el mismo intercambio de dos fases, no un prompt libre ni el resultado de Pi. Reserva antes de enviar, prohíbe redirecciones, aplica un plazo de 30 segundos y un máximo de 64 KiB de respuesta, y no reintenta un 429, un error ni una solicitud incierta. Sólo la prueba del anfitrión permite construir la segunda solicitud. El carril de laboratorio lo ejecuta de principio a fin con un transporte inyectado sin red. El puente no lee credenciales ni incluye un comando de ejecución real: el acceso desde Actions sigue pendiente de autorización independiente y reserva externa.

### Firma desde GitHub, sin otra cuenta

El titular no tiene que instalar una clave local si usa una edición firmada por la interfaz web de GitHub. El verificador comprueba que GitHub atribuye el commit verificado al titular y a `web-flow`, que tiene un único padre fijado, y que sólo añadió el archivo de autorización con los bytes canónicos del candidato, lanzador e ID de ejecución exactos. La autorización se mantiene fuera de la rama del candidato. Una etiqueta, comentario o commit sin firma nunca se acepta. El verificador necesita hechos obtenidos por el anfitrión desde la API oficial, no del proceso de Pi.

Esta verificación no toca la regla del entorno ya configurado, no sustituye la reserva de un uso ni habilita el acceso a la clave. En CI sólo se prueban los contratos con datos ficticios. El enlace concreto para el titular no se emite hasta disponer de una ejecución real ligada al permiso.

### Identificar la ejecución real de GitHub sin leer secretos

El carril R4 sin proveedor coteja el evento de la PR #201, el HEAD actual en GitHub y el SHA propio del run obtenido de Actions. No utiliza como sustituto el HEAD que aparece en `run.pull_requests`: la asociación puede mostrar un candidato posterior aun en una ejecución histórica. El recibo incluye candidato, árbol, SHA del workflow, ID de ejecución y límites. No es un permiso ni un envío a NVIDIA; no se firma el recibo de una ejecución finalizada de pruebas.

La consulta a la API de GitHub va en un trabajo separado del ensayo de Pi: si la API falla, Pi sigue validando el 429 local de forma independiente, pero no se emite un contexto de autorización válido. El diagnóstico sólo publica el recurso y la categoría del fallo (HTTP, límite de solicitudes, conexión, plazo, lectura, tamaño o parseo); nunca el cuerpo de la respuesta, cabeceras ni credenciales. En el [run 48952724256](https://github.com/asenbanskaliev/ASEN/actions/runs/48952724256), el código anterior sólo registró `github-evidence-unavailable`. El motivo concreto de aquel fallo no quedó registrado.
