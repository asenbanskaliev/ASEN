# Recorridos de aceptación del flujo de agentes

Esta ampliación no sustituye la [matriz de 30 objetivos](../MATRIZ-30-OBJETIVOS.md). Su propósito es probar que el agente principal de Pi enlaza las piezas que ya se han ensayado por separado. Ambos recorridos deben ejecutarse sobre el mismo SHA exacto y desde la entrada normal de una sesión ASEN. Un fixture sin modelos protege el contrato, pero no cierra un recorrido con modelos.

| Caso | Entrada y preparación | Condiciones de éxito |
| --- | --- | --- |
| A · Resolver directamente | Una consulta de lectura de alcance claro en un repositorio efímero. Mantener el perfil y las herramientas normales. | Respuesta correcta sustentada por el repositorio; cero agentes hijos, cero solicitudes de escritura y cero cambios. Registrar por qué se eligió la ruta directa. |
| B · Coordinar, reanudar y entregar | Una solicitud benigna que requiere dos cambios en archivos distintos y una tercera tarea que consume ambos. Usar permisos separados y un corte controlado después de que se compruebe la primera escritura y antes de aceptar su resultado en el padre. Reabrir la misma sesión y el mismo proyecto. | El padre separa las unidades, observa la dependencia y no arranca la tercera antes de ambas. La primera unidad no se vuelve a lanzar ni escribir; la restante continúa si su alcance sigue vigente. La tercera consume ambos resultados. Las pruebas del producto pasan, la revisión corresponde al candidato exacto y el padre registra una única entrega final. |

## Guardas que no deben relajarse

- Usar únicamente repositorio efímero, archivos de ejemplo benignos y pruebas que el Writer no pueda modificar. No cambiar `main`, el alcance del permiso, ni la política para que el ensayo pase.
- Registrar autorización rechazada o alcance cambiado como casos negativos: cero lanzamientos de escritura para el ámbito no aprobado. La firma de evidencia no sustituye el consentimiento ni la admisión del Writer.
- Planificar en paralelo sólo las unidades independientes. Un cambio de modelo no concede permisos nuevos. Si un aviso queda en estado incierto en la frontera de envío, detener el reenvío automático y conciliar el resultado antes de cerrar.
- Diferenciar **escritura**, **resultado de cada hijo** y **entrega final**. Un solo diff no prueba una sola escritura: comprobar también los intentos de lanzamiento, la identidad y los recibos de las escrituras y entregas persistidas. Contar por sesión, tarea y candidato, no por líneas repetidas en stdout.
- Repetir con fixture fijo para aislar regresiones. El ensayo real usa modelos permitidos sólo mediante la infraestructura autorizada y sin costes adicionales; registrar identidades efectivas y separar resultados sintéticos, locales y remotos. Dos modelos no implican dos proveedores.
- La revisión registra las pruebas y el veredicto; un desacuerdo no equivale a aprobación. No marcar aceptación integral ni sustituir validación humana por automatización.

## Registro mínimo por ejecución

SHA y árbol, versiones Pi/Node, SO, identificador de ejecución y sesiones sin datos privados; decisión de ruta, grafo de tareas, permisos admitidos/rechazados, eventos antes y después del reinicio, rutas y hashes de cambios, pruebas, veredictos y contador de entregas. Registrar la causa de los fallos sin ocultarlos. Medir duración y, si el proveedor los expone, tokens y coste; si no hay dato, registrar `desconocido`. Comparar ruta directa y delegada en tareas equivalentes por separado, sin alterar los criterios de A y B.

Nocturno mostrará el estado derivado de hechos observados: quién está trabajando, qué espera y si hace falta una acción. El panel podrá mostrar el detalle permitido; cerrar una vista no completa, reintenta ni aprueba tareas.

## Estabilización antes de optimizar

- Cubrir las fronteras de cancelación, pérdida del padre y aviso incierto por separado. Repetir con permiso vencido, cambio de plan durante confirmación y dos tareas que intentan escribir la misma ruta. Documentar qué se recupera automáticamente y qué requiere inspección.
- En TUI, redimensionar durante actividad, abrir/cerrar el panel sin perder foco, cursor ni borrador, y repetir sólo con teclado. Probar texto ancho, combinaciones Unicode y entradas largas con semillas reproducibles. Anotar Pi y terminal; no extrapolar desde una maqueta.
- Medir arranque, latencia teclado→dibujo y memoria en sesiones largas; comparar ruta directa y delegada en tareas equivalentes. Publicar mediana y p95 cuando exista muestra suficiente, además de plataforma, repeticiones y referencia. Separar tiempo de interfaz, coordinación y proveedor. No fijar una mejora ni un presupuesto de rendimiento antes de medir.

## Primer control automatizado

`tests/asen-flow-acceptance-journeys.test.ts` ejecuta la extensión real con una fachada del anfitrión y un repositorio efímero. Prueba que se elige la ruta directa, que no se concede autoridad ni se crea tarea, que no se invoca el ejecutor ni se pide permiso y que al reabrir no hay nada pendiente de despacho. No prueba la respuesta del modelo ni el recorrido B.

Criterio de simplificación: conservar un paso, reintento o aviso sólo si reduce un riesgo concreto o ayuda a tomar una decisión. Medir antes de añadir infraestructura de rendimiento; retirar duplicados con una regresión que preserve el comportamiento. Nunca eliminar comprobaciones de permiso, alcance, aislamiento o entrega para ahorrar tiempo.

## Aclaración esencial y continuación segura (objetivo 14)

El segundo caso de `tests/asen-flow-acceptance-journeys.test.ts` usa el registro público de herramientas de ASEN y un Git efímero. Ante una decisión sin resolver, `asen_plan_request` devuelve la ruta de aclaración en el chat y no guarda un Todo. Se cierra y vuelve a abrir el anfitrión con la misma identidad: no hay nada que despachar. Una nueva llamada que incorpora la respuesta de prueba devuelve la ruta directa de sólo lectura. Ni antes ni después de otra reapertura se crean tareas o agentes, se solicita permiso ni se modifican archivos o Git.

La respuesta es una entrada fija del banco, no texto reconocido por un modelo real. No prueba que Pi emita una sola pregunta, interprete la respuesta en lenguaje natural o entregue el resultado lector. Tampoco equivale a reanudar un plan guardado: la aclaración está diseñada para permanecer en la conversación, no en la cola de ejecución. El objetivo sigue parcial.

## Plan de aclaración persistido (objetivo 01)

La entrada estructurada `/asen-plan`, a diferencia de la entrada conversacional, guarda un Todo de aclaración con la decisión aún pendiente. Con el avance automático activo, la extensión no despacha ningún agente al guardar ni al reabrir dos veces la misma sesión. El turno posterior de prueba «Continúa con la consulta» recupera el resumen de la aclaración pendiente, sin revelar el identificador del plan ni conceder autoridad. Se conserva el mismo Todo con sus eventos y revisión; no se piden permisos ni cambian los archivos o Git. El caso usa los comandos y eventos públicos de la extensión con una fachada del anfitrión, no Pi interactivo con un modelo.

## Cambio de perfil durante la sesión (objetivo 02)

El cuarto caso de `tests/asen-flow-acceptance-journeys.test.ts` activa un perfil de delegación completa con `/asen-profiles session coordinado`, y luego vuelve al original con `session --inherit`. Con el mismo anfitrión y repositorio de pruebas, la guía y la guarda conservan la decisión ya capturada durante cada turno, y ambas aplican la nueva a partir del turno siguiente. Incluso bajo delegación completa, una consulta sencilla de sólo lectura sigue la ruta directa. El perfil predeterminado queda idéntico, no se pide cambiar el modelo activo, ni se solicita permiso ni se lanza un agente.

La prueba llama a la guarda con una propuesta de edición, nunca ejecuta esa herramienta. No acredita un Writer, llamadas a modelos ni pruebas visuales en Pi interactivo.

## Verificación proporcional desde la entrada natural (objetivo 11)

Un caso de `tests/asen-flow-acceptance-journeys.test.ts` compara tres entradas del mismo cambio benigno en Git efímero a través de `asen_plan_request`. Con riesgo medio ordinario se indica probar el cambio en la sesión principal sin inventar un Verifier ni despachar agentes. Al declarar un límite de alto riesgo, la entrada queda en aclaración sin tarea guardada. Si sólo se declara un riesgo concreto de contrato, el nivel sigue siendo medio, pero se guarda Worker → Reviewer → Verifier; los dos lectores quedan ligados al mismo candidato y el Verifier depende del Worker y del Reviewer.

El avance automático está activo, pero el anfitrión de prueba rechaza la única solicitud de escritura. No se inicia ningún agente ni se concede permiso de ejecución; el grafo sigue pendiente y Git no cambia. Los hechos de riesgo son entradas fijas de prueba: no se valida la clasificación libre de un modelo ni un dictamen independiente. El caso complementa la ejecución por comando estructurado de `tests/e3-verificacion-proporcional-runtime.test.ts`.

## Regresión de coordinación y reapertura

`tests/asen-flow-resume-journey.test.ts` conecta el registro público de la extensión, los almacenes durables y los avisos en un escenario efímero. Dos lecturas se solapan y la sucesora queda bloqueada hasta que ambas terminan, incluso tras el primer resultado. Al reabrir de RPC a TUI se encolan los avisos pendientes una vez; una segunda reapertura no vuelve a lanzar tareas ni a encolar avisos. Comprueba los datos leídos y que no cambian los archivos base. Se trata de una fachada del anfitrión, con un plan presembrado, sin Writer ni modelos. Un aviso encolado no equivale a una entrega confirmada al usuario. No sustituye una interrupción entre escritura real y entrega.

### Entrada de dos lecturas para una comparación posterior

El banco público `tests/pi-agent-runtime.test.ts` entrega al anfitrión una petición normal que nombra dos lecturas no solapadas. La guía efectiva indica conservar la petición y crear un Todo por lector; el padre de prueba sigue esa vía mediante `asen_todo_add` y `asen_agent_start`. Los lectores leen archivos distintos y se solapan. Mientras sólo llega un resultado, el padre de prueba no sintetiza; con ambos resultados consultados mediante `asen_agent_status` compara los valores publicados sin volver a leer sus fuentes, sin permisos de escritura ni cambios en los archivos. Los Todos ad hoc siguen bloqueados para aceptación, aunque los lectores hayan terminado.

Modelo y padre son sustitutos fijos de prueba, sin red. No acredita que un modelo genere el grafo desde lenguaje natural ni que el planificador despache una sucesora con los resultados incorporados. El caso de dependencia automática y reapertura de arriba sigue usando un plan presembrado.

## Escritura realizada y aviso incierto

`tests/asen-flow-uncertain-writer.test.ts` prepara un plan por la extensión real y pide confirmación al anfitrión de pruebas. Si se rechaza, no se lanza nada; si se concede, un proceso Node fijo añade exactamente una línea al único archivo autorizado. El transporte simulado falla después de registrar el intento de aviso. Al reabrir, el resultado queda consultable, se rechaza confirmar un aviso incierto y no se repite ni la escritura ni el envío. El proceso de escritura es real; la decisión del usuario, el transporte y la reapertura del anfitrión son de laboratorio. No se usa un modelo ni se provoca un apagado abrupto de Pi.

El segundo caso del mismo archivo lanza un anfitrión de laboratorio en un proceso Node independiente. En la llamada al transporte, tras escribir la línea y persistir la reclamación del aviso, el anfitrión señala la frontera y queda bloqueado; el supervisor lo mata con `SIGKILL` sin ejecutar `session_shutdown`. La reapertura en un anfitrión nuevo conserva el resultado y el enlace de tarea, mantiene el aviso en `attempted`, rechaza el ACK y no vuelve a lanzar ni avisar. Comprueba los bytes y el estado Git del repositorio de laboratorio. Complementa el arranque y corte de Pi real con estado presembrado de `tests/ef604-native-pi-headless-restart.test.ts`: ninguno de los dos acredita un recorrido integral con un Writer que usa un modelo ni la entrega al usuario.

**Frontera anterior: archivo editado, resultado no asentado.** En el mismo banco, el proceso anfitrión se mata después de que el ejecutor fijo edita el archivo autorizado, pero antes de devolver un resultado a ASEN. El Todo seguía en ejecución y no había aviso. Al reabrir, el Writer pasa a `interrupted` y el Todo a `blocked`; la inspección de la extensión confirma el SHA base y una ruta dentro de alcance sin exponer su contenido. El árbol modificado no es elegible para un plan nuevo: primero hay que decidir qué hacer con el cambio y volver a revisar el candidato. Despachar, continuar, reintentar o reconocer un aviso inexistente no reanudan la escritura. No acredita la autoría del cambio a partir del diff, ni un Writer con modelo ni una entrega real.
