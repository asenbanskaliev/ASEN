# Memoria de proyecto: guardar y revisar notas útiles

`asen_memory_save` guía al agente a guardar una decisión, convención o hallazgo
duradero con un tema estable y cuatro secciones: qué, para qué, dónde aplica y
cómo se verificó. Si falta evidencia, el texto queda como **No verificado**.
No registra prompts, no añade un modelo y no toca la inyección automática. Los
clientes anteriores pueden crear notas en texto libre sin reescribir una
existente; no se migran las notas anteriores.

Buscar y leer por ID son pasos distintos. Para corregir una nota estructurada,
`asen_memory_read` emite una revisión ligada a la sesión que la leyó y al estado
exacto de la nota. La operación por ID sólo aplica las secciones recibidas,
conserva las que no cambian y verifica la versión en la transacción de escritura.
Un borrado, una revisión entre medias o un cambio de ámbito no pasa la
comprobación. Un reenvío idéntico no vuelve a escribir; un título o tema
coincidente por sí solo no permite sustituir contenido. Un cambio material
mantiene la invalidación de resúmenes derivados ya fijada por el almacén.

## Banco comparativo

`node --import tsx scripts/bench-memory-curation.mts`. SQLite real, 32 temas
por cada escala (1.000 y 10.000 notas ajenas a las decisiones de prueba).
Forma base: subida por coincidencia de tema. Candidata: creación explícita,
lectura de la versión y revisión parcial. En ambas escalas, la forma base
perdió detalles útiles en 32/32 sustituciones; la candidata bloqueó las 32
sustituciones sin lectura y conservó 32/32 justificaciones, ubicaciones y
evidencias al aplicar el cambio. Los 32 reenvíos exactos por escala no
duplicaron ni modificaron la nota.

El banco mide escenarios dirigidos, no demuestra deduplicación semántica
entre títulos/temas distintos ni criterio del modelo para decidir qué merece
guardarse. Las latencias locales son variables y comparar una escritura ciega
con leer y revisar no prueba ventaja de velocidad. No se añadió índice ni
migración: el beneficio demostrado es evitar pérdida y escritura innecesaria.
