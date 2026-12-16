# Memoria de ASEN: mapa de funciones, excepciones y riesgos

**Base de la inspección:** `32e594a418e6c577db48c9b583c68fee9982de62`. Alcance: rutas de memoria ASEN en Pi, persistencia SQLite y operaciones de mantenimiento que pueden cambiar el resultado visible. Las pruebas de almacenamiento directo y las de anfitrión tienen alcances distintos. Una nota recuperada es **dato**, no una orden ni consentimiento para que un agente actúe.

## Recorrido

```text
Pi: proyecto y sesión comprobados
  ├─ consulta → búsqueda (vista breve) → lectura por ID y página
  │                                     ├─ relaciones activas
  │                                     └─ si es nota estructurada y llega al final: recibo vigente
  ├─ guardar → qué / para qué / dónde / cómo se verificó → SQLite
  │           └─ editar secciones + recibo vigente → revisión transaccional → versiones locales
  ├─ historial por fecha / sugerencias por antigüedad → títulos → abrir nota bajo demanda
  │                                              └─ marcar revisada → confirmación en Pi
  ├─ olvidar → confirmación + comprobar de nuevo sesión/proyecto → nota deja de estar activa
  │                                                             └─ se invalida su resumen derivado
  └─ cierre → resumen de observaciones admitidas de la sesión, si las hay

Pi: compactación nativa de la conversación ≠ resumen persistente de ASEN.
Mantenimiento: exportar → copiar y verificar → preparar en una base aislada → plan, no sustitución.
```

## Inventario trazable

Los nombres entre paréntesis o en código identifican las funciones reales. Las rutas de pruebas se nombran bajo `tests/` salvo indicación contraria. Un archivo citado indica evidencia sobre los escenarios que realmente contiene, no sobre todas las combinaciones de la fila.

| Superficie / función y ruta | Excepciones, resultado y riesgo residual | Pruebas que lo ejercitan |
|---|---|---|
| **Activación y puerta de proyecto/sesión.** `preparePrivateMemoryDirectory`, `createPiMemoryBinding`, `registerPiMemoryTools` (`pi-integration.ts`), `currentMemoryBinding` (`extensions/asen.ts`), resolución en `project-resolution.ts`. | Si está desactivada, sin identidad verificable, cerrada o con proyecto/sesión que no coincide, no hay acceso. Una sesión nueva, retomada o de otro proyecto no hereda la autorización anterior. Revisar equivalencia de permisos y enlaces del directorio privado en sistemas distintos de Linux. | `memory-project-resolution.test.ts`, `memory-session-identity.test.ts`, `pi-memory-integration.test.ts`, `pi-memory-writer-admission.test.ts`, `pi-memory-skill-sdk-lifecycle.test.ts` (SDK 1.2; no es prueba de las tres plataformas). |
| **Crear y deduplicar.** `asen_memory_save` → `saveProjectMemory` → `createCuratedObservation`; `readSections`, `assertCuratedSafe`, `formatCuratedNote`, `parseCuratedNote`. La vía estructurada requiere un tema estable. | Rechazo de tipos/campos/longitudes inválidos, secciones múltiples líneas, contenido privado o parecido a credencial. No se sobrescribe sólo por título. La compatibilidad con el formato libre y las escrituras administrativas no equivale a usar la misma barrera estructurada. Un filtro heurístico no garantiza detectar todos los secretos ni anonimizar notas exportadas. | `pi-memory-curation.test.ts` («Pi crea notas estructuradas, no sobrescribe por título y exige lectura vigente»), `memory-credential-normalization.test.ts`, `memory-observation-admission-runtime.test.ts`, `memory-observation-dedupe-runtime.test.ts`, `memory-observation-privacy-runtime.test.ts`, `memory-passive-capture-runtime.test.ts`. |
| **Editar nota existente.** `reviseProjectMemory` → `reviseCuratedObservation` y `curatedRevision`. Une secciones, comprueba el recibo de una lectura vigente y coteja de nuevo la revisión dentro de la transacción. | Recibo ausente, inválido, obsoleto o de otro vínculo; nota no estructurada, privacidad, sesión no vigente: rechazo. Contenido idéntico: sin cambio. No se hereda un recibo como permiso Writer ni se inventa una comprobación en el campo «cómo». | `pi-memory-curation.test.ts` («una revisión concurrente invalida el recibo y no inventa verificación»), `memory-curated-versions.test.ts`, `memory-conditional-write.test.ts` (primitivas), `memory-observation-revision-runtime.test.ts`. |
| **Búsqueda, relevancia y listas.** `asen_memory_search`, `/asen-memory search`, `MemoryLibrary.search`, `searchWithOptions`, `searchPreviews`, `memoryFtsQuery`. | Proyecto actual; la consulta mal formada se acota y no debe romper FTS; una búsqueda no es un listado de cuerpos completos. Un resultado cero no prueba inexistencia: depende de términos, límites y filtros; sesgo por coincidencia parcial/degradación es posible. | `memory-search-context.test.ts`, `memory-library-runtime.test.ts`, `pi-memory-integration.test.ts`, `scripts/bench-memory-search-excerpts.mts`. |
| **Leer nota y versiones.** `asen_memory_read`, `/asen-memory read/versions` → `readLocalMemoryPage`, `listCuratedVersions`, `readCuratedVersion`. | ID/cursor/número inválidos se rechazan; no expone nota ajena, borrada, fuera de ámbito o cuyo contenido parezca privado. Hasta 2.048 bytes UTF-8 por página; un cursor no sirve si cambia lo que identifica. Hasta cinco versiones previas, lectura explícita. Versiones fuera de búsqueda, contexto y exportación normal; olvidar, cambiar de ámbito o borrar las retira. No es copia de seguridad ni hay acción «restaurar versión» acreditada. | `pi-memory-read.test.ts` («Pi lee un recuerdo por ID en páginas, sin escrituras ni recuperar datos ajenos o borrados»), `memory-curated-versions.test.ts` (retención, borrados y cambios de ámbito), `scripts/bench-memory-progressive-read.mts`, `scripts/nocturno-memory-read-pty.mjs` (ruta de evidencia visual, no implica captura nueva). |
| **Inyección acotada de contexto.** `projectMemoryContext`, `formatContext`, `before_agent_start` (extensión). | Presupuesto predeterminado 4.096 bytes; parte inicial hasta 2.048; prioriza fijados; observaciones recientes sólo en primera petición, hasta cuatro coincidencias a demanda del texto. No sustituir el contexto de la conversación por la base de memoria. Una coincidencia puede estar desactualizada o contradecir otra. Validar todas las salidas y no sólo lectura por ID: título, tópico, fragmento, fijados y resumen son superficies diferentes. | `memory-context-format.test.ts`, `memory-search-context.test.ts`, `memory-observation-pin-runtime.test.ts`, `pi-memory-integration.test.ts`, `scripts/bench-memory-context-pressure.mts`. |
| **Historial por fecha.** `/asen-memory history` → `readOlderNotes` → `readOlderMemoryPage`. | Sólo metadatos/títulos, no cuerpos; cursor ordenado por fecha e identidad, 10 por defecto, con máximo 20 por página. Datos/cursor inválidos se rechazan, activos y proyecto condicionan la visibilidad. No es la transcripción del chat ni garantiza una instantánea entre páginas si la base cambia. | `memory-read-index.test.ts` («el historial muestra sólo títulos acotados del proyecto y pagina por fecha e identidad»; «la página devuelve como máximo veinte títulos y un cursor»), `scripts/bench-memory-read-index.mts`. |
| **Conviene revisar y comprobación humana.** `/asen-memory review [mark <id>]` → `reviewCandidates` / `readMemoryReviewCandidates` / `markMemoryReviewed`. | Antigüedad orientativa: observación 90 días, decisión 180; no caducan ni se borran. Sugerencias 10 por defecto, máximo 20. Si no hay confirmación UI o el contenido/identidad cambia, no se registra comprobación. La confirmación no edita contenido; el recibo no certifica que la afirmación sea cierta. | `memory-review-queue.test.ts` (cola sin cuerpos, sin mutaciones; revisión exacta y vuelta a revisión tras cambio material), `scripts/bench-memory-review-queue.mts`. |
| **Relaciones.** `addRelation`, `listRelations`, `markRelationReviewed`, `readActiveMemoryRelations`; primera página vigente de `readLocalMemoryPage`. | No crear vínculo consigo misma, con extremo borrado/ausente, ni entre proyectos. Se conserva dirección y marca real de revisión. Una relación de conflicto/sustitución no es resolución automática; el detalle no traslada las notas relacionadas al prompt. `listRelations` es API de almacenamiento; la vista usa sólo relaciones activas. | `memory-relations-runtime.test.ts`, `memory-read-index.test.ts` («las relaciones muestran únicamente extremos activos, conservan dirección y marca real de revisión»). |
| **Mutación administrativa, pin y olvido.** `updateObservation`, `setPinned`, `deleteObservation`, `/asen-memory forget <id>`. | El comando exige confirmación y valida proyecto/sesión tras el diálogo. Borrado normal es lógico; API de borrado duro mantiene marcador. Ni uno ni otro prometen borrado seguro de soportes, exportaciones o copias preexistentes. `setPinned` recibe un ID, no el proyecto, por lo que su llamador administrativo debe verificar la propiedad. | `memory-observation-update-runtime.test.ts`, `memory-observation-pin-runtime.test.ts`, `memory-observation-delete-runtime.test.ts`, `memory-curated-versions.test.ts`, `pi-memory-integration.test.ts`, `memory-export-consistency.test.ts`. |
| **Cierre, resumen y procedencia.** `finishPiMemorySession` → `endSessionFromObservations` (cierra sin generar resumen si no hay orígenes admitidos), `saveSessionSummary`, `getSessionSummary`, `continueSession`. | Cierre repetido/no disponibilidad no deben bloquear la salida. El resumen nuevo deriva de IDs admitidos; edición material, traslado o borrado invalidan derivados afectados; los legados sin procedencia usan invalidación conservadora. La copia v2 valida procedencia; no es captura de todo el chat ni síntesis de un modelo. Riesgo de interrupción entre cierre previsto y cierre real: separar pruebas de reinicio de los acuses/finalizaciones simulados. | `memory-summary-provenance.test.ts` (traslado entre conexiones, alteración, borrado suave y restauración staged), `memory-session-summary-runtime.test.ts`, `memory-r05-r08-restart.test.ts`, `memory-session-identity.test.ts`, `memory-recovery-runtime.test.ts`, `memory-recovery-outcomes.test.ts`. |
| **Compactación nativa del contexto.** Gestor de sesión de Pi y `scripts/bench-memory-pi-compaction-rpc.mjs`; no confundir con `finishPiMemorySession`. | El ensayo crea dos sesiones y fuerza corte de proceso después del checkpoint; comprueba el reinicio sin duplicados ni cruce. Resumen sintético de extensión, no calidad de un resumen a cargo del proveedor. No se valida caída de sistema ni almacenamiento distribuido. | `scripts/bench-memory-pi-compaction-rpc.mjs` (Pi 1.8.0 exacto, anfitrión RPC, procesos reales, servidor loopback con contador). |
| **Exportar, importar, copiar y sincronizar.** `exportProject`, `importProject`, `validateMemoryImport`, `createProjectMemoryBackup`, `readProjectMemoryBackup`, `git-sync.ts`. | Verifica ámbito, formato, marcador de borrado y huella; detecta colisión, origen alterado o exceso de tamaño. No reemplaza un destino existente. Un resultado de publicación incierto requiere reconciliar, no repetir la escritura a ciegas. Huella comprueba integridad **no** autenticidad ni cifrado. Importación no es restauración viva; las copias con datos requieren custodia privada. | `memory-export-consistency.test.ts`, `memory-export-preview.test.ts`, `memory-git-sync-runtime.test.ts`, `project-memory-backup.test.ts`, `project-memory-backup-reader.test.ts`, `project-memory-backup-preview-cli.test.ts`. |
| **Preparar y planificar recuperación.** `stageProjectMemoryBackupRestore`, `planProjectMemoryRestore`, `integrityCheck`, `repairIndexesWithBackup`. | El staging prepara una base privada aparte; el plan se niega ante estado activo, identidad/propiedad incierta, rutas iguales, proyectos ajenos, colisiones o WAL/SHM presente/desconocido. No sustituye una base en uso. Reparación crea copia previa en ruta nueva. Una vista previa positiva no hace el intercambio ni garantiza que el sistema después siga en las mismas condiciones. | `project-memory-restore-stage.test.ts`, `project-memory-restore-plan.test.ts`, `memory-doctor-runtime.test.ts`, `memory-migrations.test.ts`, `memory-durability.test.ts`, `memory-persistence.test.ts`. |

Los archivos de implementación citados sin directorio están bajo `src/memory/`, salvo `extensions/asen.ts`.

## Evidencia y límites de aceptación

- **Criterio de regresión:** pruebas unitarias, integración SQLite, negativas de privacidad/validación, separación de proyectos, dos conexiones/procesos, exportación y restauración staged. Los ensayos de Pi deben distinguir SDK instalado, interfaz textual simulada y anfitrión real. Juntar estas evidencias no equivale a revisión independiente.
- **Rendimiento:** los bancos de `scripts/bench-memory-*.mts` son sintéticos. Registrar filas, consultas, bytes, familia del sistema, versión de Node, p50/p95 y fixture antes de comparar; comparar contra la misma máquina, mismo fixture y configuración. No trasladar tiempos de ejecución paralela de `node:test` a latencia de producto.
- **Fuzzing y fallos:** fortalecer de forma incremental un corpus reproducible para UTF-8/cursor y temas/títulos, combinaciones válidas e inválidas de envoltorio de respaldo, secuencias de edición/borrado/importación y mutaciones de esquema. Añadir comprobaciones de invariantes (ningún proyecto ajeno, ningún texto oculto en contexto; salida consistente después de evento repetido) y escenarios de corte de escritura y E/S. Los casos negativos existentes no equivalen a fuzzing exhaustivo ni a cobertura medida de cada rama.
- **Siguientes comprobaciones prioritarias:** auditoría de privacidad cruzada en búsqueda/resúmenes de datos legados o importados y pantallas de confirmación; matriz Pi 1.8 en Windows, macOS y Linux para todos los comandos (foco, teclado/ratón, tamaños y cancelación); evaluación real de utilidad/relevancia y tamaño del contexto antes/después, sin datos ni credenciales reales. No promover la copia staged a sustitución automática de una base viva.

### Ejecución observada en el SHA de base

- Linux, Node 24.22.3: **315/315** pruebas de 46 archivos de memoria, 0 fallos, 0 omitidas.
- Pi 1.8.0 RPC nativo: dos proyectos, cuatro procesos reales, un acuse ignorado y una caída tras persistir. Una entrada de compactación por sesión, reapertura sin duplicar, sin cruces y **0 llamadas a modelos**.
- Bancos sintéticos: búsqueda con 15 escenarios y 10.000 filas, 13 aciertos con fragmento centrado frente a 5 con prefijo (quedan dos pérdidas con texto largo; p95 0,929 ms frente a 0,806 ms). Historial con 5.000 filas por proyecto: proyección acotada 1.144 bytes y p95 de 19,073 ms, frente a exportación 18.502.829 bytes y p95 de 140,441 ms. Valores de este anfitrión, no SLA de producción.

### Cómo repetir sin proveedores

```sh
# Desde el repositorio y con las dependencias del lock instaladas.
PI_OFFLINE=1 node --import tsx --test tests/*memory*.test.ts
# Con Pi 1.8.0 exacto en ruta separada:
PI_OFFLINE=1 node scripts/bench-memory-pi-compaction-rpc.mjs /ruta/al/pi-coding-agent-1.8.0
```

## Ampliación de esta auditoría

- La búsqueda explícita reserva las vistas de notas importadas cuyo título o
  cuerpo contiene señales de privacidad. Mantiene el ID y orden, pero no
  devuelve el texto reservado. La prueba `memory-credential-normalization.test.ts`
  incluye 300 casos con semilla fija, un caso de espacios largos y recuperación
  mediante SQLite. No certifica ausencia de todo secreto; el contexto
  automático heredado y el saneamiento histórico no cambian.
- Los bancos vuelven a dejar documentado el coste de seguridad. En 10.000
  registros, la búsqueda conservó 13/15 hechos, con los mismos dos límites
  para términos muy largos; la mediana/p95 medidas en el laboratorio no
  representan tráfico de producción. La lista de revisión acotada midió
  32,5 ms p95 frente a 165,1 ms exportando y filtrando un proyecto de 10.000
  notas en el mismo banco sintético.
- El inventario se refiere a superficies de memoria, no a todas las funciones
  de ASEN. No declara cobertura de cada rama ni una auditoría humana.

## Brechas reproducidas y corregidas en la auditoría posterior

| Área | Reproducción sintética y control añadido | Evidencia |
|---|---|---|
| Contexto automático y ámbito | Las vistas explícitas ya podían reservar el cuerpo, pero el contexto previo al turno seguía leyendo recuerdos personales/globales del mismo proyecto y una nota importada o resumen con indicios de credenciales. Pi ahora limita contexto y búsqueda al ámbito proyecto y a los tipos de nota previstos, comprueba el contenido **antes** de truncar y omite un resumen reservado, sin retroceder a otro resumen. El rellenado de notas se acota; puede mostrar menos si los candidatos se descartan. | `pi-memory-context-privacy.test.ts`; `bench-memory-context-privacy.mts`. |
| Olvido durante confirmación | Revalidar sólo sesión/proyecto no impedía borrar una versión cambiada por otra conexión durante el diálogo. Se cotejan en la misma transacción la sesión activa y la versión exacta que el usuario vio. Rechazo explícito si cambió; no se toca nota, historial ni copias. | `pi-memory-integration.test.ts`: otra conexión edita antes de devolver confirmación; la versión nueva no se borra. |
| Validez de copias | El envoltorio admitía dos continuaciones vivas del mismo padre que SQLite no podía restaurar. El lector y escritor estrictos rechazan esa copia antes de preparar el destino; una hermana cerrada sigue siendo válida. No se altera el importador legado. | `project-memory-backup-reader.test.ts`, regresión controlada y recorrido de archivo. |

Banco del contexto (12 consultas por escala, SQLite real, ruido de 1.000 y
10.000 notas): la base entregaba texto fuera de la política en 12/12 casos
por escala. El candidato conserva 12/12 hechos válidos de prueba
y entrega 0/12 textos fuera de la política. p95 local 1,67→1,79 ms y
3,91→4,81 ms (base→candidato) con datos sintéticos. Las comprobaciones
heurísticas no acreditan ausencia de todo secreto, borrado forense ni
calidad del modelo. Los resúmenes históricos sin procedencia tampoco se
reescriben.
