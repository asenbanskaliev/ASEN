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

### Próximo ensayo: editar un rol sin activar su perfil

La selección de perfil y de densidad no prueba la edición de un modelo en la misma vista. Comparar estas tres variantes usando el mismo perfil de prueba y una terminal del mismo tamaño:

| Variante | Hipótesis a comprobar |
| --- | --- |
| Selectores encadenados actuales | Funcionan con teclado en espacio estrecho; comprobar cuántos pasos y cuánto contexto se pierde al editar otro rol. |
| Tabla de roles con ficha en la misma vista | Permite ver el modelo guardado, el activo y el borrador sin cambiar de pantalla; candidata para terminal ancha. |
| Lista compacta de roles con edición expandible | Conserva una sola columna en terminal estrecha; comprobar si se entiende qué rol y qué valor se están editando. |

Para comparar: partir de un borrador de chat y un perfil guardado distinto del activo; abrir Perfiles desde un control visible sin enviar el borrador; modificar el modelo de un rol; guardar sin activar; volver al mismo punto. Validar bytes del perfil, modelo activo, posición del cursor y borrador. Repetir con Esc y con cambio de sesión: no guardar el borrador de perfil. Una acción visual no otorgará autoridad de escritura ni ejecutará un modelo. Medir pasos, errores y latencia antes de elegir. Luego iterar sobre tres puntos: indicar qué es guardado frente a activo, mostrar cambios sin guardar y mantener selección/foco al cambiar el ancho.

Ratón sólo se acreditará cuando un clic en coordenadas del contenido renderizado obtenga el resultado esperado bajo Pi 1.8.0 en modo de pantalla completa; el modo normal conserva navegación de teclado. Una captura real debe mostrar versión, plataforma, estado guardado y activo sin datos privados. Las variantes y mejoras de este apartado son hipótesis, no pantallas ni métricas verificadas.
