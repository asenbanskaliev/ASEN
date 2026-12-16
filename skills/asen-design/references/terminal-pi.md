# Diseñar una superficie de Pi sin recargar el espacio de trabajo

Esta referencia complementa el modo terminal de `asen-design`. No cambia la arquitectura, los permisos, el tema elegido ni los flujos de aprobación. Una petición de crítica o diseño no concede permiso para modificar código o preferencias. Usa los guiones del proyecto antes de añadir infraestructura.

## Del problema a una decisión

1. Nombra la superficie (chat, editor, cabecera, panel o página), el trabajo que ayuda a hacer y el problema verificable. Conserva la jerarquía y el lenguaje visual de Nocturno salvo que el encargo diga lo contrario.
2. Captura el antes desde una PTY real. Fija versión exacta de Pi, sistema, commit, columnas × filas, tema y estado reproducible. Una imagen reconstruida desde ANSI se identifica como tal; un mockup no acredita comportamiento.
3. En una pantalla nueva o rediseño completo, compara tres alternativas con el mismo contenido y tamaños. Elige por claridad de la tarea, espacio útil, contraste y navegación; registra un motivo concreto para descartar cada alternativa. Tras seleccionar, evalúa al menos tres retoques pequeños y aplica sólo los que mejoren algo observado. En un ajuste puntual no crees variantes que no ayudan a decidir.
4. Si hay autorización para implementar, modifica sólo la superficie identificada. Repite captura y acciones con lo demás constante. Una regresión se corrige y se vuelve a medir, no se oculta.

## Qué probar

| Escenario | Comprueba que… |
| --- | --- |
| 160 columnas | El panel lateral acompaña al chat y no repite rama, conductor, contexto ni estado si ya están arriba. |
| 105 columnas | El panel pasa a una hoja independiente y no roba ancho al chat. Las páginas a pantalla completa ocultan logo, conversación y editor. |
| 58 y 42 columnas | Se conserva lo esencial, las acciones caben y se pueden distinguir. Quita iconos redundantes antes que texto; prueba contenido largo, Unicode y redimensionado sin destrozar la composición. |
| Entrar, seleccionar, cancelar, volver | Teclado operativo; ratón real cuando el anfitrión lo admita; arrastrar no activa un clic; Escape vuelve con punto de inserción y borrador intactos. Verifica selección y desplazamiento si la superficie los ofrece. |
| Conversación y medida | Tu mensaje se distingue por superficie más oscura; no hace falta etiquetar cada respuesta del asistente. Abrevia contexto como K y M. No muestres métricas ni estados que la sesión no observó. |
| Rendimiento | No metas lecturas de disco/red o cálculos repetidos en el render. Si tocas el render, comprueba desbordamiento, parpadeos y el trabajo por actualización antes y después; no declares una mejora sin medirla. |

Guiones ya disponibles: `scripts/nocturno-gallery-pty.mjs` para las cuatro anchuras y `scripts/nocturno-panel-profiles-pty.mjs` para interacción y tamaño. Selecciona también la prueba focal de la superficie. Ejecuta en anfitrión efímero y sin llamadas a modelos para comprobación puramente visual. Una comprobación en Linux no acredita el ratón ni la terminal en Windows o macOS.

## Ejemplos de entrada

- «Mejora cómo se ve y se usa el panel a 42 columnas» → modo terminal; comprueba la vista compacta, el regreso y el borrador.
- «Decide el contrato del almacenamiento local» → arquitectura; no cargues esta referencia.
- «Evalúa la barra y el cambio de su fuente de datos» → dos decisiones separadas; prueba lo visual y verifica el contrato arquitectónico.
- «Dime si la barra se entiende, no cambies nada» → crítica de sólo lectura, sin editar ni cambiar preferencias.

Devuelve superficie, problema observado, opción seleccionada y por qué, capturas comparables, pruebas exactas y casos que no pudieron verificarse. No declares aprobado el diseño ni toda la plataforma a partir de una sola captura.
