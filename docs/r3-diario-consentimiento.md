# R3: diario persistente de consentimiento

Este corte aporta un adaptador para el verificador Ed25519 de #195. No lee variables del agente, no firma, no solicita ni concede consentimiento y no se conecta al despacho ni a proveedores.

El host debe preaprovisionar un directorio dedicado, canónico, privado y con sus ascendientes protegidos, en almacenamiento local Linux/macOS. Nunca debe ubicarlo bajo un árbol editable por Writers, ni permitir a estos correr bajo una identidad que pueda modificar el diario. Windows falla cerrado hasta que se pruebe una implementación equivalente. Esto no demuestra protección ante eliminación, restauración de copias o manipulación por el administrador del almacenamiento.

Una creación exclusiva decide el único ganador entre procesos. Se sincronizan el marcador y el directorio antes de devolver éxito. Un marcador incompleto, un error o un vencimiento durante la operación no autorizan la ejecución; no se borra la reserva en caliente. La retención deliberada evita reciclar nonces. El host debe vigilar capacidad y gestionar recuperación sin reutilizar la clave/ámbito de un diario restaurado.

Próximo paso: revisión independiente de la configuración real del host, política de rotación y conexión con validación fresca del plan y WriterAdmission. Los resultados son pruebas sobre fixtures sin proveedor, no autorización productiva ni aceptación R3 integral.

## Comprobación del ámbito vivo sin despacho

`createLiveFixConsentVerifier` vuelve a leer la revisión CAS del Todo y el ámbito exacto después de consumir el nonce. Si el ámbito cambia, desaparece o vence el plazo, no hay recibo y no se devuelve el nonce. La interfaz todavía no está conectada al despachador.

Para la futura conexión, el lector del host debe reconstruir el ámbito desde el Todo seleccionado, la instrucción exacta mostrada, el plan persistido, la propuesta y el candidato Git revisado; no debe copiar valores del consentimiento. En `dispatchNextPlanTask`, conservar la confirmación interactiva por defecto y separar la planificación del permiso de escritura. El consentimiento firmado no reemplaza `WriterAdmission`, el CAS del Todo, ni las verificaciones de identidad Git, árbol y dependencias que ya se repiten bajo el bloqueo del lanzamiento.

Ante pérdida, restauración o incertidumbre del diario, detener el carril firmado. Como recuperación conservadora, usar otra clave fijada por el propietario tras deshabilitar todos los verificadores de la anterior, junto con un diario nuevo bajo custodia del host. No volver a habilitar la clave anterior ni reutilizar sus consentimientos. Sin un mecanismo externo que impida restaurar la clave fijada o un diario viejo bajo esa misma clave, esto es un procedimiento de operación, no una garantía automática contra retrocesos. No configurar la clave o el diario desde el entorno del Writer ni desde archivos editables por éste.

## Lector canónico del alcance Writer

`readFixWriterConsentSnapshot` reconstruye el alcance desde el Todo Fix persistido, la comprobación de elegibilidad del despachador y el árbol Git inspeccionado. Vincula propuesta, sesión, revisión CAS, instrucción final, ámbito de escritura y el candidato exacto; el digest usa el dominio `asen.fix-writer-live-plan/v1`. En este camino el Fix parte del mismo HEAD al que está anclado el plan (base y candidato coinciden); el árbol revisado puede incluir cambios de trabajo distintos de ese commit. Cambiar el Todo, el plan o el árbol exige una firma nueva. No se convierte la revisión del Todo en un SHA Git ni se confunde el árbol con el commit.

El fixture abre un repositorio temporal y el almacén Todo real, comprueba el recibo con una clave efímera y demuestra que un recibo válido no cambia el Todo ni reemplaza la negativa de `confirm`. Un cambio en el árbol después de consumir el nonce invalida el recibo; restaurar el árbol no permite reusar la firma. El doble chequeo reutiliza el guardia del despachador, pero no crea tokens `WriterAdmission` ni lanza agentes. Sigue pendiente adaptar el origen del plan y conectar un host operativo con custodia y confirmación de propietario sin autoaprobación.

## Composición del anfitrión de evidencias

`openFixWriterConsentEvidenceHost` une el lector canónico con el diario durable y la clave pública fijada por el anfitrión. Acepta sólo el propósito Writer y rechaza otro repositorio o un diario que se solape con el árbol candidato. La prueba usa claves efímeras y el Todo y Git reales: una firma de otra clave se rechaza; la correcta no puede repetirse al reabrir el diario. Windows rechaza el diario por diseño.

El anfitrión de pruebas no arranca ningún Writer, no sustituye la aprobación interactiva y no lee secretos. Para activar un anfitrión operativo queda por elegir la custodia del propietario y comprobar que el proceso Writer no puede alterar la política ni el diario. El chequeo de rutas no demuestra ese aislamiento.

El carril de evidencia firmada admite el mismo máximo de 100 rutas exactas que la propuesta Fix persistida, sin truncarlas. Conserva el límite independiente de 16 KiB por documento firmado; si se supera cualquiera de las cotas, no entra en este carril ni consume el nonce. El tipo de objetos Git debe ser homogéneo: las revisiones y el árbol son todos SHA-1 o todos SHA-256. El formato no afirma que se haya ensayado Pi con un repositorio SHA-256.

El fixture de corrección de un archivo usa ahora el runtime y el enlazador reales: primero rechaza la edición sin confirmación y comprueba que no se creó ningún agente. Luego, con evidencia de reproducción del defecto y una confirmación aparte del anfitrión de pruebas, un proceso Node fijo hace una única escritura y deja un enlace persistido. La misma suite pasa de 1/2 a 2/2; no se usa un modelo, Pi ni la autoridad de un repositorio operativo.

## Comprobación reproducible del reinicio posterior al Writer

En Linux o macOS, ejecutar `node --import tsx --test tests/r3-fix-signed-consent-red-green.test.ts`. Es un único recorrido local de laboratorio: observación roja real de Node, una escritura acotada tras confirmación separada simulada, suite verde y reapertura de los diarios Todo, enlace y agente. El reconciliador deja el Worker en `succeeded` y exige revisión independiente; repetir la reconciliación no cambia la revisión guardada y volver a pedir el despacho exacto no inicia otro Worker ni muestra otro permiso. Tras una doble revisión simulada del workspace corregido, el Todo conserva ese mismo estado y registro de enlace. Windows no recorre este caso porque el diario de firma no está admitido en ese anfitrión.

La revisión de workspace verifica el árbol corregido, pero no es el rejuicio de los hallazgos congelados del Todo ni la aceptación humana. Esta prueba tampoco es caída de proceso Pi, verificación de proveedores o aprobación real; no cierra R3 ni habilita entrega.
