# Rediseño de ASEN dentro de Pi

Candidato de seguimiento: PR #201. Nocturno será el tema por defecto de ASEN si el usuario no ha elegido uno; cambiar el aspecto no modifica perfil, modo de permisos ni herramientas. Las versiones históricas conservan su evidencia; Pi 1.8.0 se comprueba en un carril separado antes de cambiar el lock de ejecución.

Este registro separa intención, implementación, validación y aceptación. No confirma todavía ningún bloque nuevo. Los comandos existentes son una entrada compatible, no la navegación principal.

| Bloque | Pantallas y alcance | Evidencia previa a aceptación |
| --- | --- | --- |
| 0. Tema y compatibilidad | Paleta Nocturno, tema explícito respetado y degradación sin color. Arranque de Pi 1.8.0, TUI/RPC/JSON/print. | Tema elegido antes/después, contraste, arranque sin proveedor y ningún cambio de permisos. |
| 1. Sesión | Bienvenida sólo en chat nuevo; conversación y editor nativos; actividad del agente junto al editor, contexto en el pie; lateral facultativo o panel a demanda. | Sesión nueva y reanudada, foco al cerrar, estado observado vs ausente, anchos reales y redimensionado. |
| 2. Perfiles | Tabla por rol, origen, modelo, esfuerzo y alternativas. Guardar, usar en sesión y predeterminar separados. | Borrador, cancelar, guardado sin activar, foco, ratón y teclado. |
| 3. Plan y agentes | Tareas y dependencias, roles, trabajos, avisos y recuperación sin duplicados. | Un permiso explícito para el alcance correcto; consulta por separado de escritura, reanudación y detención. |
| 4. Cambios y revisión | Diff por archivo en el mismo inspector; evidencia, veredictos y aceptación por separado. | Sólo lectura por defecto; no aceptar un candidato cambiado; volver al mismo punto. |
| 5. Navegación y ajustes | Sesiones recientes, historial, memoria, habilidades, uso, diagnóstico, apariencia y ayuda. Los comandos se mantienen y son buscables. | Aislamiento por proyecto/sesión, vista previa sin persistencia, permisos sin cambios, consumo desconocido sin falsos ceros. |

Para cada pantalla, comparar tres variantes con el mismo escenario y la misma versión de Pi. Criterios: número de pasos, foco, comprensión del siguiente paso, errores y latencia. Elegir con evidencia, no por cantidad de controles. Después de aceptar la variante, aplicar al menos tres mejoras concretas y volver a probar.

La [guía de diseño y aceptación por pantalla](nocturno-diseno-paginas.md) fija la jerarquía, los estados que nunca deben confundirse y las comprobaciones particulares para cada vista.

La batería combina contrato y permisos, navegación real en pseudoterminal, capturas, Unicode/fuzzing determinista, recuperación, pruebas de duración, latencia y memoria. Las cifras de rendimiento se comparan contra la línea base del mismo entorno; el tiempo del proveedor se mide aparte. Mostrar como pendiente cualquier plataforma, flujo o medida que no se haya probado.

No se incorpora Desktop ni un segundo motor de terminal. El flujo de agentes avanza en paralelo, con autorizaciones separadas y sin confundir pruebas de laboratorio con evidencias de un Writer real.

Los [recorridos de aceptación del flujo de agentes](aceptacion-recorridos-agentes.md) dan dos escenarios de referencia al chat y al panel: respuesta directa sin agentes y trabajo coordinado con reanudación. Los estados de Nocturno deben poder distinguir un bloqueo que requiere al usuario de una espera automática.

Primer corte del bloque 1: la bienvenida conserva accesos completos antes que ejemplos cuando falta espacio. La barra ya existente conserva las alertas y añade accesos observados a Panel, Perfiles y Cambios de solo lectura cuando hay ancho. No añade otra barra, no altera el pie de Pi y no implementa clics, panel nuevo ni los estados finos del agente.

Simplificación: se retira un refresco redundante de fin de turno. Si el texto visible no cambia, no se pide otro redibujado a Pi; se conservan las observaciones, las alertas nuevas y el reinicio del estado visual al cambiar de sesión. Esto reduce trabajo redundante, no demuestra aún una mejora de latencia.

Implementar por recorridos: **Chat → Panel → Cambios** primero; luego **Perfiles → sesión → ajustes**; después completar revisión, historial y diagnóstico sin duplicar configuraciones. Cada tanda debe poder usarse de principio a fin y conservar teclado, foco, borrador y permisos. La [matriz de 39 comandos](nocturno-cobertura-comandos.md) vincula cada acción con una pantalla y un ensayo seguro. Registrar por separado inventario, ejecución funcional y prueba visual real.

**Recorrido de teclado en Pi.** Alt+W abre Panel sin enviar el borrador; se puede cambiar o desactivar en `/asen-customize keymaps` (o con `ASEN_PANEL_KEY`), y sigue disponible `/asen-panel`. No usamos Alt+P: en Windows/WSL es un atajo para cambiar de modelo. Desde Cambios, Enter abre el selector de archivos de solo lectura y muestra el diff sin sustituirlo por un aviso de cierre. La prueba `scripts/nocturno-chat-panel-changes-pty.mjs` conserva también la posición del cursor al cerrar, comprueba el estado Git y bloquea modelos. La matriz Pi 1.8.0 y este recorrido del Pi del lock se registran por separado.

### Recorrido nativo: Perfiles → sesión → ajustes

En `/asen-profiles`, **Use this session** aplica el perfil de enrutamiento sólo a la sesión actual; no es **Make default** ni cambia el modelo principal de Pi. El mismo menú abre **Visual settings** para densidad, posición del panel, preset, posición de cabecera y superficie. Cada selector reutiliza la configuración que ya existe en `/asen-customize`: se guarda sólo al elegir un valor, y Esc cancela el selector sin guardar. Los ajustes visuales son del usuario, no del perfil, y no cambian permisos ni modelos.

El ensayo PTY de Pi 1.8.0 usa un perfil y preferencias de prueba, recorre la selección con teclado y distingue cancelación y persistencia sin activar modelos. No acredita entrada con ratón, edición exhaustiva de perfiles ni todas las combinaciones de apariencia, y no cambia el lock de ejecución de ASEN.

### Editar un rol sin activar su perfil

La selección de perfil y de densidad no prueba la edición de un modelo en la misma vista. Comparar estas tres variantes usando el mismo perfil de prueba y una terminal del mismo tamaño:

| Variante | Hipótesis a comprobar |
| --- | --- |
| Selectores encadenados actuales | Funcionan con teclado en espacio estrecho; comprobar cuántos pasos y cuánto contexto se pierde al editar otro rol. |
| Tabla de roles con ficha en la misma vista | Permite ver el modelo guardado, el activo y el borrador sin cambiar de pantalla; candidata para terminal ancha. |
| Lista compacta de roles con edición expandible | Conserva una sola columna en terminal estrecha; comprobar si se entiende qué rol y qué valor se están editando. |

Para comparar: partir de un borrador de chat y un perfil guardado distinto del activo; abrir Perfiles desde un control visible sin enviar el borrador; modificar el modelo de un rol; guardar sin activar; volver al mismo punto. Validar bytes del perfil, modelo activo, posición del cursor y borrador. Repetir con Esc y con cambio de sesión: no guardar el borrador de perfil. Una acción visual no otorgará autoridad de escritura ni ejecutará un modelo. Medir pasos, errores y latencia antes de elegir. Luego iterar sobre tres puntos: indicar qué es guardado frente a activo, mostrar cambios sin guardar y mantener selección/foco al cambiar el ancho.

Para el primer corte se elige la ficha vertical: los mismos campos caben en ancho amplio y estrecho, y la ruta de sesión permanece separada. El selector de modelo filtra el catálogo local y no comprueba disponibilidad remota. La marca de cambios pendientes, la ruta de sesión y el retorno conservan significado aunque el color del terminal no distinga matices. Guardar persiste configuración del perfil; no activa el perfil, no cambia el modelo principal y no altera el predeterminado. Si cambia el perfil guardado mientras la ficha está abierta, pide reabrir en lugar de sobrescribirlo.

El recorrido PTY de Pi 1.8.0 en Linux comprueba la ficha a 160, 105, 58 y 42 columnas, cancelación por clic visible, guardado por teclado y rechazo de edición concurrente sin sobrescritura, sin llamar a modelos. En modo normal se mantiene el recorrido nativo anterior. No acredita todavía equivalencia visual en Windows o macOS, velocidad comparativa ni una prueba humana.

### Panel de trabajo: lateral y hoja superior en Pi

La [referencia nativa del dossier comparativo](estudio-comparativo-y-propuesta-optima-sistemica.md#panel-nativo) usa un panel continuo a la derecha cuando hay ancho y una hoja superior a demanda cuando no lo hay. Deja el editor y el estado fuera de la hoja; los contadores resumen y cada sección despliega sus detalles. Trasladamos ese patrón a ASEN, no su app de escritorio, catálogo de permisos ni dependencias. El lateral existente de ASEN se conserva en pantalla completa a partir de 140 columnas y si Pi permite componer el árbol. Si no, el editor de Pi mantiene todo su ancho. En un ensayo exploratorio en Pi 1.8 de Linux se observaron las secciones laterales a 160 columnas, no a 105, sin invocar modelos.

| Alternativa para el panel bajo demanda | Qué gana y qué pierde |
| --- | --- |
| Cuadro centrado existente | Conserva contexto, pero parte visualmente la conversación y deja controles de retorno poco visibles. |
| Hoja superior, bajo demanda | Una superficie para el trabajo, con chat y barra debajo. Trata ratón y teclado como entradas del mismo control. |
| Lateral permanente en toda anchura | Más información simultánea, pero reduce el espacio del chat precisamente cuando más se necesita. Descartado en ancho estrecho. |

Para el corte siguiente elegimos la hoja superior en ancho estrecho y conservamos el lateral de ancho amplio. No se presupone que una implementación distinta del host ofrezca ratón: la [API TUI de Pi 1.8.0](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/tui.md#handle-mouse-input) enruta eventos en pantalla completa y mantiene el terminal normal como alternativa de teclado. No sustituir el editor ni su pie. No añadir una segunda lectura de Git o de los diarios sólo para dibujar.

Mejoras que deben probarse sobre la variante elegida: un retorno visible, navegación y desplazamiento del panel sin mover la conversación, y secciones con contadores plegables. Probar apertura desde el chat con borrador, clic sobre contenido renderizado, rueda, plegado, redimensionado, retorno y borrador/cursor intactos. Ver los cambios será una consulta; la hoja no autoriza ni ejecuta tareas. Perfiles de consulta y edición no se consideran equivalentes. Medir pasos y latencia antes de atribuir una mejora de rendimiento.

### Barra de trabajo: siguiente corte

La cabecera actual identifica ASEN, no reúne todos los datos de trabajo; el pie de Pi sigue presente. Para la variante superior, utilizar una sola fila propia: proyecto/rama, conductor y modelo elegido (modelo que responde sólo si difiere y se ha observado), contexto y uso medido. Al estrechar, retirar primero ruta, versiones y métricas secundarias; conservar señal de contexto y avisos. Cerca del editor, dejar sólo la acción siguiente o el estado actual verificado: pensando, herramienta en marcha o a la espera de una respuesta. No repetir el mismo dato arriba, abajo y en el lateral. Respetar la opción de barra inferior o dividida cuando el usuario la haya elegido. Contrastar la composición con la [referencia del dossier](estudio-comparativo-y-propuesta-optima-sistemica.md#panel-nativo), sin sustituir el editor ni inventar datos del proveedor.

Integraciones muestra como máximo dos filas bajo el título en las vistas generales: cantidades de comandos y herramientas observadas, y acceso al detalle. `≥` indica inventario parcial; `?`, que no se pudo observar. Las rutas, los nombres y los diagnósticos completos se conservan al entrar en la sección; un registro presente nunca acredita conexión ni disponibilidad del proveedor.

### Identidad al iniciar y lateral de lectura rápida

La marca de ASEN se dibuja en celdas del terminal, con el acento del tema activo. En una sesión nueva se usa la marca de tres filas si hay espacio; en estrecho basta la firma de texto, y se cede espacio a los accesos del editor. No se repite al reanudar, en RPC ni en agentes hijos. Si Pi avisa de un arranque pero no permite distinguir una sesión nueva de una guardada, no se inserta ninguna bienvenida.

El lateral reserva su espacio para lo que hay que mirar: títulos con contadores alineados, tareas y bloqueos antes que el inventario, y una sola línea útil de Integraciones cuando hay observación. En el ensayo comparativo inicial de Pi 1.8 en Linux a 160×32, las seis secciones pasaron de 18 a 6 filas de contenido en el mismo proyecto vacío. Esa medida es de ese caso de diseño, no de rendimiento ni de sesiones con trabajo. Los diagnósticos completos siguen en el panel a demanda. Un cero local sólo se muestra cuando se pudo observar la fuente local; si la fuente de hijos falta, eso se indica por separado.

### Editor Nocturno: dar prioridad al borrador

Se compararon tres tratamientos: dejar los bordes de Pi y añadir una línea guía; añadir una caja con controles, que requiere gestionar anchura y zonas de clic; o redibujar sólo los bordes que Pi ya reserva. El tercero da identidad al editor sin sumar filas ni desplazar el autocompletado. El rótulo discreto `› Mensaje` ocupa el borde superior; abajo queda sólo el remate visual, no una fila de ayuda. Los indicadores del propio Pi tienen prioridad sobre el rótulo cuando está trabajando o hay texto desplazado.

Se usa el editor base de Pi (misma lógica de escritura, ratón, envío, teclas y sugerencias). El marco se instala sólo al abrir una sesión TUI Nocturno en la serie 1.8 cuando la API confirma que el editor no está personalizado y que no hay borrador. No se recompone al escribir, redimensionar o aplicar otro tema. No autoriza acciones ni reemplaza diálogos. Las preferencias explícitas y los anfitriones sin las API necesarias conservan el comportamiento nativo.

El ensayo PTY de Pi 1.8.0 verifica inicio, `/new` y reapertura con Nocturno implícito, Sistema explícito y `--use-theme system`; reduce a 58 columnas y comprueba pegado multilínea Unicode y la edición en la posición del cursor por la vía nativa, sin invocar proveedores. El contrato focal comprueba el ancho del marco, las señales nativas de trabajo/desplazamiento, el cambio de tema sin rearmar el editor y la no sustitución de un editor registrado por otra extensión.

La barra superior separa tres grupos: proyecto y rama, modelo y respuesta, contexto. Los iconos son de una celda, no requieren una fuente especial y nunca sustituyen nombres ni niveles de alerta. Ceden espacio antes que el texto; los avisos conservan su signo y el color es un refuerzo, no la única señal.

En Pi 1.8.0, Nocturno con la barra arriba y pantalla completa mueve la información del pie a **Sesión** en el lateral. A poco ancho, se consulta desde Panel → Sesión o con `/asen-panel session`. `/asen-panel status` conserva su salida compacta anterior. Se mantienen en el área principal los avisos que requieren atención y los mensajes publicados por otras extensiones. Si se detectan extensiones ajenas que podrían gestionar el pie, se prefiere el pie nativo en modo automático; Pi no expone el dueño de ese componente. `/asen-customize footer native|auto|panel` permite elegir explícitamente. No cambia el modelo, los permisos ni los ajustes de Pi.

El lateral y la hoja a demanda comparten marcas geométricas discretas detrás del nombre de cada sección. Las marcas no indican éxito ni permiso; los triángulos siguen señalando apertura y plegado. El nombre, el dato y la acción para volver tienen preferencia sobre adornos. El recorrido de la matriz combina terminal ancha (lateral), intermedia y estrecha (hoja a demanda), además de una terminal corta: comprueba foco, borrador, plegado real y acceso a los mismos datos al pasar de un formato a otro.

### Conversación: tu mensaje y la respuesta

Se marca sólo la intervención humana: **Tú** en negrita dentro del bloque azul de Nocturno. La respuesta se conserva como Markdown nativo de Pi, con el ancho disponible y sin cabecera de autor. Es una decoración del historial visible; el borrador, los avisos, las llamadas a herramientas y el contenido guardado o enviado al modelo no se modifican. Con un anfitrión que no exponga el transformador público, se conserva la distinción de color original, sin alterar el contenido.
