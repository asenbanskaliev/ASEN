# R3: diario persistente de consentimiento

Este corte aporta un adaptador para el verificador Ed25519 de #195. No lee variables del agente, no firma, no solicita ni concede consentimiento y no se conecta al despacho ni a proveedores.

El host debe preaprovisionar un directorio dedicado, canónico, privado y con sus ascendientes protegidos, en almacenamiento local Linux/macOS. Nunca debe ubicarlo bajo un árbol editable por Writers, ni permitir a estos correr bajo una identidad que pueda modificar el diario. Windows falla cerrado hasta que se pruebe una implementación equivalente. Esto no demuestra protección ante eliminación, restauración de copias o manipulación por el administrador del almacenamiento.

Una creación exclusiva decide el único ganador entre procesos. Se sincronizan el marcador y el directorio antes de devolver éxito. Un marcador incompleto, un error o un vencimiento durante la operación no autorizan la ejecución; no se borra la reserva en caliente. La retención deliberada evita reciclar nonces. El host debe vigilar capacidad y gestionar recuperación sin reutilizar la clave/ámbito de un diario restaurado.

Próximo paso: revisión independiente de la configuración real del host, política de rotación y conexión con validación fresca del plan y WriterAdmission. Los resultados son pruebas sobre fixtures sin proveedor, no autorización productiva ni aceptación R3 integral.
