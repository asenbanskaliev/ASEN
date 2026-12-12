# Validación comparada de las skills del flujo de ASEN

Base publicada: `364e24df1e7a4ae8bea08c0731335d453c48fcb9`. El objetivo de este corte es aclarar decisiones y entregas de trabajo **sin cambiar el comportamiento ejecutable, el coste, la autoridad ni la política de pruebas**. Se analizaron 16 skills; se modifica sólo el subconjunto con un problema concreto y un criterio de aceptación comprobable.

## Contraste antes y después

| Punto del flujo | Criterio observable en el contrato | Qué no cambia |
| --- | --- | --- |
| Elegir ruta y reanudar | Separar investigación de escritura; retomar significa recomendar el siguiente paso, no ejecutarlo automáticamente. | Una ruta elegida no concede permiso Writer. |
| Pasar trabajo entre agentes | El relevo fija el estado esperado; si el repositorio o candidato efectivo difiere, detener. Un informe no es autorización. | No se admite una segunda delegación por defecto ni se inventa una identidad. |
| Planificar | Rastrear criterio y escenario hasta una tarea; devolver rollback junto con la unidad si corresponde. | Una propuesta, un Todo o un escenario no autorizan escrituras. No se impone un nuevo esquema obligatorio de identificadores. |
| Ejecutar y corregir | Si aparece trabajo fuera del ámbito, parar y devolver la propuesta al planificador. La corrección de un defecto requiere admisión Writer aparte. | No se reutiliza el alcance anterior ni se deja que un dictamen habilite un Writer. |
| Revisar, verificar y archivar | El dictamen y la comprobación se ligan a un candidato; archivar no equivale a aceptar, publicar o fusionar. | No se debilitan RED/GREEN, pruebas exigidas, ni consentimiento y aceptación humanos. |

## Resultado del contraste

- Se editaron 15 de las 16: `odd`, `context-init`, `explore`, `status`, `phase-protocol`, `apply`, `proposal`, `specification`, `tasks`, `archive`, `safe-change`, `review`, `verify`, `defect-workflow` y `ts-testing`. Se dejó `tdd` intacta: su contrato ya distingue modos y guardas.
- Las trece regresiones de contrato detectan las carencias en los textos anteriores y comprueban las aclaraciones nuevas. Para reproducir el negativo, copiar sólo los tres tests dedicados a un checkout de la base y ejecutarlos allí; el positivo usa los mismos tests en el candidato. Revisar los fallos por nombre, no tomar cualquier error de arranque como negativo válido.
- `verify` conserva la repetición GREEN si TDD la exige; la reutilización descrita se limita a evidencia fresca exacta **fuera de esa excepción**. `context-init` mantiene JSON como salida esperada y distingue ese contenido del envoltorio del anfitrión; no se cambia el parser.

## Criterio de aceptación

1. Correr las pruebas focales con las mismas entradas y guardas. Una prueba de texto puede demostrar una aclaración de contrato, **no** que un modelo respete esa prosa en lenguaje natural.
2. Probar identidad, secciones y rutas en Pi real con RPC `get_commands`, sin iniciar turnos ni utilizar claves. Ejecutar los controles existentes de artefactos, admisión, alcance, evidencia y aceptación con datos de prueba.
3. No llamar mejora de rendimiento a un recorrido sintético ni a un menor número de líneas. No cambiar el analizador de artefactos para imponer JSON interno sin un consumidor y una migración comprobados. No deduplicar GREEN TDD ni relajar su repetición controlada sin probar evidencia fresca y obsoleta en el recorrido real.

Los escenarios futuros de rendimiento requieren un consumidor real del relevo, medir lecturas, bytes y tiempo para las mismas tareas, y mantener resultados y negativas idénticos. En este corte se comprobaron las guardas existentes, no el ahorro de tokens ni un recorrido integral con modelos.
