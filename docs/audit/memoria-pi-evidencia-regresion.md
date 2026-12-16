# Auditoría ejecutable de memoria en Pi

## Cómo se valida

- Contratos SQLite y aislamiento: `node --import tsx --test tests/{memory*,pi-memory*,project-memory-*}.test.ts` con un directorio de usuario efímero. Prueba escrituras condicionales, edición concurrente, alcance, persistencia, versiones, restauración y borrados.
- Propiedades con datos sintéticos: `tests/memory-context-format.test.ts` prueba todos los límites de byte del fixture UTF-8. `tests/memory-credential-normalization.test.ts` prueba 300 variantes reproducibles de identificadores sintéticos y caracteres de formato; la búsqueda explícita y la lectura por ID no entregan texto reservado en ese banco.
- Host real: `tests/pi-memory-skill-sdk-lifecycle.test.ts` recorre guardado, búsqueda, lectura, revisión, recuperación y un intento de escritura sin autorización. `scripts/nocturno-memory-read-pty.mjs` usa Pi 1.8.0 con paquete comparado byte a byte; verifica teclado, ratón, paginación y persistencia sin cambios (DB y WAL, no marcas de lectores en SHM).
- Fallos y recuperación: apertura simultánea, migración revertida y restauración en staging se prueban en la suite de almacén. `scripts/bench-memory-pi-compaction-rpc.mjs` comprueba dos sesiones reales intercaladas y pérdida de acuse después de que Pi escriba su punto de control, no antes.
- Rendimiento: `scripts/bench-memory-context-pressure.mts`, `bench-memory-search-excerpts.mts`, `bench-memory-progressive-read.mts`, `bench-memory-curation.mts` y `bench-memory-review-queue.mts`. No equiparar bytes a tokens ni latencia local a calidad del modelo.

## Garantías y límites

La lectura, búsqueda explícita y pantalla por defecto no activan agentes ni
amplían permisos. Ciertos datos importados que parecen credenciales pasan a
una vista previa reservada: la búsqueda mantiene su identidad y orden, pero
no expone ese título o cuerpo. Los patrones no certifican la ausencia de
secretos. La nueva proyección no cambia la inyección automática de memorias
ni sanea retrospectivamente SQLite o copias ajenas. La confirmación de revisar
una nota no confirma el trabajo del agente ni la veracidad del contenido.

No se atribuyen al SHA actual pruebas históricas de otros SHA. Una prueba
sintética no es aceptación humana; un navegador o PTY de Linux no certifica
el ratón en los otros sistemas. No se afirma durabilidad ante pérdida eléctrica
ni borrado forense. Quedan fuera de esta auditoría las funciones no relacionadas
con memoria y la calidad de respuestas de proveedores reales.
