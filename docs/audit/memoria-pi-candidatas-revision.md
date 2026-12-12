# Bandeja local de notas candidatas a revisión

La bandeja muestra notas del proyecto que conviene volver a comprobar. Usa
intervalos deliberadamente sencillos: 90 días para una observación y 180 para
una decisión, desde su creación o desde una comprobación explícita. Son umbrales de revisión orientativos,
no fechas de caducidad verificadas. No se aplica a resúmenes ni a peticiones.
Cambiar, fijar, leer o deduplicar una nota no se interpreta como una
verificación nueva. Fijarla tampoco la oculta de la bandeja. Un cambio
material invalida la comprobación anterior.

`readMemoryReviewCandidates` recibe una conexión y un proyecto ya verificados
por el anfitrión. La fecha es UTC y las notas con fecha de creación de legado
no fiable se omiten. Ordena por la fecha sugerida más antigua, con orden
estable por ID; devuelve diez registros por omisión y acepta entre uno y
veinte. Devuelve sólo título saneado, identificador, tipo, fecha de
creación/revisión sugerida y marca de fijación. Excluye notas personales,
globales, ajenas o borradas, sin consultar cuerpos. Puede ser ejecutada
en una conexión SQLite de sólo lectura.

No marca, altera, oculta ni elimina recuerdos; tampoco hace llamadas a
modelos, escribe a la nube ni envía alertas. Abrir la nota y corroborarla
con evidencia actual son operaciones distintas de estar en la bandeja.

Banco reproducible: `node --import tsx scripts/bench-memory-review-queue.mts`.
Compara una consulta acotada con exportar y filtrar toda la base del proyecto
en Node, y comprueba que devuelven exactamente los mismos diez IDs en cada
iteración. El control es una alternativa de implementación, no una medición
de otro producto.
