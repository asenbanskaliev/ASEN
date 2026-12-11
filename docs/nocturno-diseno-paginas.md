# Nocturno: diseño y aceptación por pantalla

Cada pantalla tiene una pregunta principal. La barra, el chat y el lateral comparten paleta y espaciado, pero no repiten información. En ancho suficiente, la conversación conserva el centro y el lateral queda a la derecha; en estrecho, el detalle se abre bajo demanda. El color y los iconos ayudan a mirar, pero los nombres, estados y acciones se entienden sin ellos.

El panel lateral es un acceso rápido, no una página. Al abrir una página dedicada en Pi 1.8 de pantalla completa, una capa opaca ocupa todas las filas y columnas, también las vacías: no se ve el logotipo, la conversación, el editor, la barra ni el lateral detrás. La página identifica la sección y ofrece una salida visible; cambiar el tamaño no debe destapar el chat. Al salir, Pi restaura el foco y el borrador sin reescribirlos. Este patrón ya se aplica a Ajustes, Plan, Actividad, Integraciones, Cambios, Revisión y a la ficha de Perfiles con sus pasos de selección principales. Los diálogos especializados de Perfiles y las demás pantallas tienen que migrarse y probarse por separado. El terminal en modo normal y los usos sin interfaz conservan las entradas compatibles.

La [separación visual de superficies de VS Code](https://code.visualstudio.com/api/references/theme-color) sirve de referencia para afinar el propio Nocturno, no para añadir otro tema. Se usan grafito suave en las páginas, azul claro en el foco y una selección azul apagada. Los diffs conservan verde y rosa suaves junto a `+` y `-`, y el violeta queda como acento secundario del código. No se copian iconos ni se añade ninguna franja al editor; Nocturno sigue siendo el predeterminado sin preferencia explícita.

| Vista | Qué debe entenderse de un vistazo | Decisión de diseño | Tres refinamientos que se comprueban en Pi |
|---|---|---|---|
| Bienvenida y ayuda | ¿Dónde empiezo? | Marca original sólo en chat nuevo; accesos reales antes que ejemplos. | Logo compacto; acciones intactas al estrechar; ninguna bienvenida al reanudar. |
| Conversación | ¿Qué escribí y qué contestó el asistente? | «Tú» en el bloque del usuario; la respuesta empieza directamente, sin etiqueta ni recuadro. | Formato de Markdown intacto; un rótulo por mensaje; mismo historial tras reabrir. |
| Editor, barra y Sesión | ¿Qué puedo hacer ahora y en qué estado estoy? | Entrada limpia, estado observado arriba y datos secundarios en Sesión. | Aviso por delante del adorno; modelo y contexto sin repetir; borrador y cursor intactos. |
| Plan y tareas | ¿Qué se hará, en qué orden y qué falta? | Siguiente paso y bloqueos primero; dependencias y alcance en el detalle. | Separar listo de autorizado; agrupar terminadas; consulta sin despacho. |
| Actividad | ¿Quién trabaja y en qué? | Estados junto al nombre del agente; diario y salida bajo demanda. | Distinguir espera de bloqueo; indicar fuente ausente; conservar posición al investigar. |
| Cambios | ¿Qué archivos cambiaron? | Selector de archivos y diff legible; separar Git observado y atribución a la sesión. | Rutas estrechas legibles; cambios no atribuidos señalados; salir sin tocar Git. |
| Revisión | ¿Qué falta verificar? | Veredicto y evidencia separados de aceptar o corregir. | Mostrar desacuerdo; identificar candidato; bloquear una aceptación desactualizada. |
| Perfiles y apariencia | ¿Qué está guardado y qué usa esta sesión? | Ficha del rol; el guardado del perfil no equivale a usarlo ni definirlo por defecto. | Marca de cambio pendiente; conservar rol al redimensionar; cancelar sin persistir ni activar. |
| Historial, memoria y uso | ¿Qué datos existen y de qué ámbito son? | Contexto de sesión/proyecto arriba; filtros antes de resultados; borrado separado. | Estado vacío distinto de desconocido; vista previa antes de alterar datos; no confundir tokens con coste. |
| Integraciones y diagnóstico | ¿Qué pudo observar ASEN? | Portada de inventario, sin inferir conexión; detalles por Comandos, Herramientas y Perfiles. | Una frase común de conectividad; procedencia sólo en el detalle; inventario parcial distinto de cero. |

Para cerrar una vista, comparar tres composiciones con el mismo escenario: la actual, una que reduzca los pasos y otra que reduzca la densidad. Evaluar foco, errores, comprensión de la siguiente acción y latencia. Aplicar tres mejoras a la elegida y comprobar una sesión nueva y otra reanudada, teclado y clic sobre controles realmente visibles (si Pi lo permite), y anchos de 160, 105, 58 y 42 columnas. Una captura real no sustituye las pruebas de estado, persistencia, alcance o regresión. El [inventario de comandos](nocturno-cobertura-comandos.md) vincula las entradas existentes con las pruebas, sin asumir que una pantalla ya esté terminada.

## Comparación concreta: Integraciones

Se descartó el volcado completo como portada: obliga a buscar entre decenas de filas y repite que la conexión se desconoce. También se descartó una tabla con columnas fijas de estado y procedencia: al reducir el ancho, se perderían los nombres o el contexto. La portada con tres secciones conserva el resumen y abre sólo el grupo pedido. Desde el panel, **Abrir Integraciones** abre la página con ratón o con Intro sobre la sección. `/asen-integrations` sigue admitiendo `comandos`, `herramientas` y `perfiles` para entrar directamente. En la página, Esc vuelve del detalle a la portada y de la portada al chat. El detalle se desplaza sin mover el título.

La pantalla nunca comprueba conectividad. «Sin lectura» no significa vacío, «0 reportados» no significa desconectado y «parcial» no significa total. La salida de los modos no interactivos se mantiene.

En la segunda pasada, comparamos la lista que dejaba vacía casi toda la vista, tres tarjetas de igual peso y un espacio dividido entre navegación y detalle. La tercera aprovecha el ancho sin repetir la ficha al estrechar. Cambios comprobables: cabecera contrastada con retorno, navegación persistente desde 96 columnas y pie de acciones fijo; por debajo vuelve a una columna y conserva la sección. El [dossier comparativo](estudio-comparativo-y-propuesta-optima-sistemica.md#páginas-de-escritorio-como-referencia-visual) documenta la referencia de escritorio y el límite de la adaptación.

## Cambios: explorar sin editar

Se compararon el selector con salida al chat, una sola lista expandible y el índice junto a la vista previa. La tercera conserva el archivo seleccionado junto al diff desde 110 columnas; en estrecho se navega del índice al diff y de vuelta sin perder la selección. Los tres refinamientos son el contador de alcance parcial, el contraste de líneas añadidas y retiradas, y un pie que explica qué controla el teclado. Sólo se lee el diff al pedirlo; no prepara archivos, no crea commits y no acepta una revisión. Una ruta igual en dos worktrees se distingue por su raíz y se vuelve a verificar antes de abrirla.


## Revisión: consultar no es aceptar

`/asen-panel review` y **Abrir Revisión** en el panel muestran la observación local de la sesión, con índice y detalle juntos desde 100 columnas. En terminal estrecho se abre el detalle por separado; Esc vuelve a la lista y finalmente al borrador. El detalle empieza por el dictamen declarado y los hallazgos, antes del identificador y candidato. Sólo muestra hallazgos estructurados de un agente completado con un único vínculo válido de la sesión, proyecto y rol. Las revisiones de hijos son un contador observado, no una copia de sus informes; las lecturas parciales o no disponibles se indican. La página no verifica recibos, no acepta, no corrige y no lanza agentes; el desacuerdo dual sigue visible en la ruta de revisión que lo produjo. Este corte no completa toda la aceptación de pantalla.

Se valoraron tres composiciones: el resumen del panel (rápido, pero insuficiente para leer un hallazgo), un informe largo de todos los resultados (pierde la relación entre tarea y dictamen) y un índice con la ficha seleccionada (permite consultar sin abarrotar la pantalla). La tercera incorpora tres refinamientos de diseño: deja el dictamen y la advertencia de verificación juntos; conserva el título y el retorno independientemente del contenido; y en estrecho mantiene la selección al volver de la ficha. Las pruebas de layout y ratón usan datos de laboratorio; la portada y la devolución del foco se comprobaron en Pi 1.8 real en Linux. Una revisión dual ni una aceptación se simulan en la página.

## Plan y Actividad: índice y ficha

Usar el mismo escenario para comparar: dos lecturas independientes, una tarea que espera ambas, una tarea bloqueada y una terminada. La prueba se repite con una fuente temporalmente inaccesible y con una sesión reabierta. Plan responde qué falta y Actividad responde quién está trabajando; no son dos copias del mismo listado.

| Composición | Ventaja | Riesgo |
|---|---|---|
| Cronología única | Explica bien qué ocurrió y cuándo. | Una cola activa queda enterrada entre resultados anteriores. |
| Tablero de estados con tres columnas | Hace visibles las tareas activas y los bloqueos en terminal ancha. | En 58 o 42 columnas trunca títulos y dependencias y fuerza desplazamiento horizontal. |
| Índice por prioridad y detalle inspeccionable | Conserva orden y selección al pasar de dos columnas a una. | El segundo paso debe ser evidente tanto con teclado como con ratón. |

El primer corte implementa la tercera opción. Tres refinamientos que se verifican por separado:

1. Mostrar bloqueos y ejecución observada antes que la lista cerrada. Decir «planificada» o «dependencias pendientes», no «autorizada» ni «a punto de arrancar» por inferencia.
2. En la ficha, mostrar sólo las dependencias observadas y separar los agentes de esta sesión de los hijos enlazados. Una fuente no disponible conserva su aviso; no equivale a cero.
3. Mantener el título, la salida y el foco. En 160 y 105 columnas se prueba índice y ficha simultáneos; en 58 y 42 se prueba el paso de índice a ficha y vuelta a la misma fila. El borrador y cursor del chat se conservan.

Plan abre desde **Abrir Plan** en Tareas o `/asen-panel todos`. Actividad abre desde **Abrir Agentes** o **Abrir Trabajos**, o `/asen-panel agents|jobs`. Las pestañas Agentes y Trabajos conservan su propio foco. La pestaña de Agentes no expone mensajes del agente ni mezcla los hijos; presenta su contador como observación separada cuando está disponible. Trabajos consulta el registro que el panel ya ofrece y muestra el último tramo de la salida retenida sólo al abrir la ficha; historial y ejecución actual son estados distintos. Las órdenes existentes conservan su contrato; navegación, filtros, apertura y Escape no despachan, reanudan, cancelan ni aplican cambios. Los oráculos funcionales deben comprobar diarios y Git intactos, cero llamadas a modelos, cambio de sesión sin fuga de filas, pulsación/arrastre sin activar y clic en el control visible. No se declaran resultados ni tiempos hasta ejecutar ambos recorridos en Pi 1.8.


## Ajustes: presentación sin cambiar la autoridad

Se compararon tres opciones: mantener un selector por comando, juntar todo en un formulario de muchos campos y usar un índice de seis preferencias con edición de una sola propiedad. La primera dispersa el valor actual; la segunda mezcla guardados y es difícil de usar en 42 columnas; el índice mantiene foco, lectura y guardado acotado. Abre con `/asen-customize` sin argumentos o desde **Visual settings** en Perfiles, en Nocturno y Pi 1.8 de pantalla completa. El host regular, el tema explícito ajeno y los argumentos existentes conservan su ruta anterior.

Tres refinamientos verificables: cada fila muestra su valor antes de entrar al selector; el detalle distingue valor guardado, predeterminado y archivo no válido; y confirmar **Guardar cambio** es distinto de elegir una opción. En ancho suficiente, la descripción aparece junto a la lista; en estrecho, muestra el mismo estado y las acciones de retorno. Escape desde la confirmación no escribe. Guardar usa el fichero y las guardas existentes, conservando otros ajustes. No modifica permisos, modelos, perfiles, consentimiento ni atajos; las entradas específicas siguen disponibles.


## Datos: estado antes que contenido

Historial, Memoria y Uso comparten una página de consulta. Frente a un inventario de textos o tres páginas desconectadas, las pestañas permiten cambiar de fuente sin perder el contexto. Al abrir sin argumentos `/asen-history`, `/asen-memory` o `/asen-usage`, se muestra la pestaña correspondiente. El primer refinamiento identifica proyecto, sesión o instalación local según la fuente; el segundo distingue cero de no observado; el tercero separa las operaciones que pueden cambiar estado, sin ejecutarlas desde la página. Búsqueda, recuperación, borrado y consentimiento conservan sus subcomandos y confirmaciones. Los contadores se leen sin reparar archivos y nunca se muestran textos privados ni se confunde coste informado con factura.

## Páginas de permisos, perfiles y consulta

- **Permisos** (`/asen-mode menu`, `/asen-yolo menu`): el modo actual y el predeterminado se muestran por separado. Se eligió lista y explicación juntas en ancho amplio; en estrecho la explicación queda debajo. Elegir abre una segunda página: «Cancelar» tiene el foco y «Aplicar a esta sesión» sólo está disponible cuando cabe toda la advertencia. No se toca el predeterminado ni el consentimiento del Writer. Auto sin revisor no puede activarse. Los anfitriones sin Nocturno de pantalla completa conservan el selector anterior.
- **Perfiles**: crear, renombrar, borrar y editar alternativas abren una página con su alcance y efecto. Borrar no confirma por omisión. Guardar un perfil sigue siendo distinto de activarlo. Las entradas de nombre y modelo reutilizan las validaciones anteriores.
- **Ajustes**: Idioma, Presentación y Estilo de respuesta comparten la página y muestran qué se cambiará antes de guardar. El índice de atajos es opaco; escribir una nueva combinación o confirmar su restauración sigue usando los controles nativos. Los comandos explícitos conservan sus nombres y parámetros.
- **Consultas**: el diario del agente lee sólo los últimos avisos persistidos de la sesión y proyecto; no es una transmisión en vivo. Las estadísticas y las métricas de flujo no convierten un coste desconocido en cero. Las carpetas Git aisladas tienen una ficha de estado y una guía de preparación; los pasos que crean o recuperan carpetas conservan los diálogos de autorización.

## Ajuste visual: más espacio sin eliminar controles

El lateral derecho reserva 45 columnas en lugar de 50 cuando Pi admite esta distribución; el umbral de apertura no cambia. La barra dice «Orquestador» y, en estrecho, reduce antes la separación entre grupos que el nombre del proyecto. La marca conserva ASEN en letras de bloques y muestra «PI Shell» en pequeño; el tema sigue llamándose Nocturno.

Para «Tú» se descartó el azul pizarra más claro de la primera maqueta: no respetaba el contraste de superficies ya probado. Se conserva un azul tinta suficientemente oscuro, sin repintar la respuesta del asistente. En Perfiles, guardado y sesión tienen superficies separadas y un divisor antes de las rutas. Ajustes da acceso a la página de Permisos reutilizando las confirmaciones existentes.

## Límites de Pi 1.8: Chat, Perfiles y Permisos

Stitch sólo da referencias de jerarquía, contraste y distribución. El diseño de ASEN se decide en **celdas del terminal**, no en píxeles: Pi dibuja filas de texto y estilos ANSI. La tipografía y los glifos disponibles dependen del terminal; no importamos HTML, fuentes, sombras, ni atajos del prototipo.

| Vista | Terminal ancho | Terminal estrecho |
|---|---|---|
| Chat | Panel lateral fijo a partir de 140 columnas en el modo automático compatible: 45 columnas de panel y 3 de separación. | A 120, 105, 58 o 42, conservar conversación y editor; en vez de encogerlos para encajar un panel fijo, abrir el panel aparte. |
| Perfiles | Desde 96 columnas y 13 filas, ficha de dos columnas. «Perfil guardado» se edita; «Sesión actual» es una referencia de sólo lectura. | Una columna. «Guardar», «Usar en esta sesión» y «Hacer predeterminado» conservan sus acciones separadas. Abrir la ficha no activa nada. |
| Permisos | Seleccionar y aplicar son dos pasos. El alcance y las salvaguardas deben verse completos antes de habilitar «Aplicar a esta sesión». | A 42×18 permite revisar y cancelar con teclado. A 32×8 la confirmación no cabe y se bloquea, aunque se pulse Intro. Al ampliar de nuevo se enfoca «Cancelar». Teclado y ratón también se bloquean si el tamaño cambió, aunque Pi todavía no haya redibujado el nuevo fotograma. Si falta espacio se abrevia «Esc · Volver» a «Esc» antes de recortar el título. |

En una página abierta no se dibujan chat, logotipo ni editor detrás. El ratón sólo actúa cuando Pi y el terminal entregan el evento correspondiente; navegación, cancelación y confirmación siguen disponibles por teclado. A falta de la composición de pantalla completa, se conservan los selectores y comandos anteriores. Esto describe límites de diseño, no la aceptación del flujo de agentes ni una garantía para cualquier versión o terminal.

### Contexto sin ensanchar el editor

- En la barra editorial, desde 105 columnas y sólo si sobra sitio: «11% ctx 128,5K/1,2M». El par procede de la misma lectura de Pi y no depende de la compactación. No está relacionado con facturación ni cuota.
- Ante falta de espacio se retira primero el par, sin quitar un aviso ni el acceso al Panel. Las vistas de 58/42 no añaden contadores rutinarios; **Panel → Sesión** conserva el detalle observado. Si falta el uso, no se presenta como cero.

### Cambios, Datos, Integraciones y Paleta

- **Cambios:** si hay varias carpetas de Git, cada raíz tiene una marca ordinal de la lista (#1, #2). Al recortar una ruta, se preservan el nombre del archivo y, si cabe, el nombre corto de la raíz. El marcador no se usa como ruta o permiso. En estrecho, el pie indica cómo volver al índice sin salir de la página.
- **Datos:** Historial indica cuántas entradas hay y si se guardan; Memoria muestra recuerdos y resúmenes; Uso separa entrada/salida de la sesión y marca datos parciales o ausentes. La portada no revela textos ni atribuye esos datos a la cuenta del proveedor. En pantalla amplia, la fila seleccionada usa el inspector; en estrecho basta una línea de resumen.
- **Integraciones:** un filtro en curso queda fijo al recorrer los resultados. El pie conserva la salida y el cambio de sección. Los inventarios siguen distinguiendo presencia de conexión verificada.
- **Paleta:** «No ejecuta» aparece antes del texto largo. Se anuncian las teclas de confirmación/cancelación del propio anfitrión cuando se conocen; elegir una sugerencia sólo explica cómo usarla.
