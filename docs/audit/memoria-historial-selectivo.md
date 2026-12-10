# Índice explícito de notas antiguas y relaciones existentes

Referencia de diseño: [historial opcional de Engram en Pi](https://github.com/Gentleman-Programming/engram/blob/2b5772c73db00d5c6292fdbf69a76c48af7a9214/plugin/pi/README.md#compact-memory-tool-rendering). La propuesta conserva la conexión SQLite de ASEN y no imita todo Engram. No añade motores, proveedores, migraciones, captura ni contexto automático.

- `readOlderMemoryPage`: recibe el proyecto ya verificado y una fecha UTC exclusiva. Devuelve sólo identidades, títulos limitados, clase y fijado. Hasta 20 entradas y cursor por fecha/ID, incluso con fechas empatadas. No devuelve contenidos, resúmenes de sesión, recuento global ni versiones. Sólo incluye notas activas de ámbito proyecto, no prompts. Las identidades/fechas inválidas no salen; una frontera de legado inválida puede terminar la paginación.
- `readActiveMemoryRelations`: una consulta con ambos extremos activos del mismo proyecto y ámbito. Devuelve hasta 8 conflictos o sustituciones ya registrados, dirección y marca de revisión observada. Que una arista exista no implica que haya sido revisada, ni afirma que su contenido siga siendo cierto. No analiza semántica. Las relaciones de una nota eliminada o reclasificada no aparecen.
- Proyección de sólo lectura con paginación por cursor, **no** instantánea de varias páginas. Un borrado/actualización durante la navegación puede cambiar las páginas siguientes. No conserva otra copia de la nota; abrir un ID exige volver a verificar ámbito y vigencia.

## Banco y criterio de adopción

`node --import tsx scripts/bench-memory-read-index.mts`; dos proyectos SQLite, mismo tamaño por proyecto, cuerpos sintéticos de ~3,4 KB, 200 aristas, 30 iteraciones medidas después de 4 iniciales. La base **simula** la implementación ingenua de un historial con la exportación existente; no atribuye esa operación a la búsqueda actual de Pi.

| Filas por proyecto | Exportación p95 | Página selectiva p95 | Proyección directa p95 | Índice SQL adicional (ensayo) p95 | Bytes JSON exportación → página |
|---|---:|---:|---:|---:|---:|
| 500 | 33,350 ms | 9,977 ms | 6,673 ms | 0,575 ms | 1.872.329 → 1.123 |
| 5.000 | 162,533 ms | 20,722 ms | 23,973 ms | 0,853 ms | 18.502.829 → 1.144 |

Con 200 aristas, cargar todas y abrir sus cuerpos dio p95 45,903/13,735 ms frente a 5,606/1,022 ms del JOIN acotado. La variación entre escalas no establece una tendencia; los números son orientativos en una máquina compartida. Las reducciones de bytes son de una **proyección explícita** comparada con exportación, no ahorro de tokens demostrado.

Se favorece la proyección selectiva que ordena sólo identidades y lee títulos de la página elegida. No se añade el índice del ensayo: exige una migración y mantenimiento en escrituras, y no se midió el impacto en ellas. Sin ese índice, la lectura no trae todos los cuerpos a JavaScript pero SQLite aún puede escanear/ordenar internamente. Es razonable en una acción manual; no colocarlo por turno. Si el historial real supera la escala ensayada o su latencia visual lo justifica, medir índice selectivo y escrituras antes de elegirlo.

Pruebas directas con SQLite: cursor por desempate, límite, títulos/secretos, ámbito ajeno/personal, prompt, borrado suave y duro, dirección, marca de revisión, lectura sobre conexión read-only. El helper no registra herramientas ni vistas por sí solo; la capa Pi debe enlazarlo únicamente a rutas explícitas.
