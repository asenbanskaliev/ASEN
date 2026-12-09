# R3: diario persistente de consentimiento

Este corte aporta un adaptador para el verificador Ed25519 de #195. No lee variables del agente, no firma, no solicita ni concede consentimiento y no se conecta al despacho ni a proveedores.

El host debe preaprovisionar un directorio dedicado, canónico, privado y con sus ascendientes protegidos, en almacenamiento local Linux/macOS. Nunca debe ubicarlo bajo un árbol editable por Writers, ni permitir a estos correr bajo una identidad que pueda modificar el diario. Windows falla cerrado hasta que se pruebe una implementación equivalente. Esto no demuestra protección ante eliminación, restauración de copias o manipulación por el administrador del almacenamiento.

Una creación exclusiva decide el único ganador entre procesos. Se sincronizan el marcador y el directorio antes de devolver éxito. Un marcador incompleto, un error o un vencimiento durante la operación no autorizan la ejecución; no se borra la reserva en caliente. La retención deliberada evita reciclar nonces. El host debe vigilar capacidad y gestionar recuperación sin reutilizar la clave/ámbito de un diario restaurado.

Próximo paso: revisión independiente de la configuración real del host, política de rotación y conexión con validación fresca del plan y WriterAdmission. Los resultados son pruebas sobre fixtures sin proveedor, no autorización productiva ni aceptación R3 integral.

## Comprobación del ámbito vivo sin despacho

`createLiveFixConsentVerifier` vuelve a leer la revisión CAS del Todo y el ámbito exacto después de consumir el nonce. Si el ámbito cambia, desaparece o vence el plazo, no hay recibo y no se devuelve el nonce. La interfaz todavía no está conectada al despachador.

Para la futura conexión, el lector del host debe reconstruir el ámbito desde el Todo seleccionado, la instrucción exacta mostrada, el plan persistido, la propuesta y el candidato Git revisado; no debe copiar valores del consentimiento. En `dispatchNextPlanTask`, conservar la confirmación interactiva por defecto y separar la planificación del permiso de escritura. El consentimiento firmado no reemplaza `WriterAdmission`, el CAS del Todo, ni las verificaciones de identidad Git, árbol y dependencias que ya se repiten bajo el bloqueo del lanzamiento.

Ante pérdida, restauración o incertidumbre del diario, detener el carril firmado. Como recuperación conservadora, usar otra clave fijada por el propietario tras deshabilitar todos los verificadores de la anterior, junto con un diario nuevo bajo custodia del host. No volver a habilitar la clave anterior ni reutilizar sus consentimientos. Sin un mecanismo externo que impida restaurar la clave fijada o un diario viejo bajo esa misma clave, esto es un procedimiento de operación, no una garantía automática contra retrocesos. No configurar la clave o el diario desde el entorno del Writer ni desde archivos editables por éste.
