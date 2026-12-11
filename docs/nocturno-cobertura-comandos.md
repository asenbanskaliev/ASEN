# Nocturno: cobertura de los 39 comandos ASEN

Fuente: src/runtime/ui/command-catalog.ts y tests/command-catalog.test.ts. Inventario del PR #201, **38 comandos estándar + 1 de la extensión opcional**. El inventario no demuestra que todos se ejecuten en Pi.

- **Contrato:** K = unidad o dependencia interceptada; F = fixture efímero; A = confirmación con dobles, sin ejercer autoridad real. Las referencias de la tabla son el punto de partida, no recibos de Pi.
- **Consulta de terminal:** C = operación consultiva; sólo tiene evidencia del paquete interactivo si figura en un recorrido con recibo.
- **Recorrido con estado:** verifica una selección, cancelación, restauración del foco o lectura de datos concretos; el recibo diferencia esos efectos de la mera apertura. No acredita ejecución con modelos ni aceptación integral.

Las rutas de pruebas de la tabla son relativas a tests/.

| Pantalla y comando | Ensayo y oráculo | Prueba de partida / hueco |
|---|---|---|
| Inicio /asen | C estado/identidad, sin ejecutar | extension-runtime-commands.test.ts |
| Inicio /asen-help | C exacto, desconocido, inventario vivo | command-guide.test.ts |
| Inicio /asen-commands | C/F lista, filtros, vacío y sin UI | command-palette-integration.test.ts |
| Inicio /asen-palette | F buscar, cancelar, seleccionar sólo presenta ruta | command-palette-integration.test.ts, native-command-palette.test.ts |
| Sesión /asen-panel | F ancho/estrecho, sección disponible/ausente, sesión cambiada | ide-panel.test.ts, panel-observation-integration.test.ts |
| Sesión /asen-continue | F sin sesión, sin almacén, vacío, >5 y finalizadas excluidas: sólo resume, no despacha | primer contrato público en nocturno-command-entrypoints.test.ts |
| Sesión /asen-todos | F activos, archivo, vacío y aislamiento de otra sesión/proyecto | extension-state-commands.test.ts |
| Sesión /asen-history | F/A redacción, cancelar no rellena editor, borrar sólo fixture | history-usage.test.ts, history-selection-scope.test.ts |
| Flujo /asen-route | F decisión directa/ambigua/delegada, no despacha | workflow-selection-extension.test.ts, odd-route-evidence.test.ts |
| Flujo /asen-plan | F/A mostrar/validar/cancelar; dispatcher spy | workflow-selection-extension.test.ts, plan-dispatcher-role-boundaries.test.ts |
| Flujo /asen-worktrees | F/A preview/estado; operación interceptada; alcance inválido rechazado | parallel-worktree-command.test.ts |
| Actividad /asen-agents | F sólo propios y observado, ausencia de proveedor | agent-lifecycle.test.ts, extension-state-commands.test.ts |
| Actividad /asen-task-agents | F dependencias/bloqueos, falta de almacenes, sólo consulta | workflow-selection-extension.test.ts |
| Actividad /asen-agent-inspect | F ID propio/ajeno/ausente, salida saneada | agent-inspect-output-boundary.test.ts |
| Actividad /asen-agent-follow | F diario presembrado y tail finito, cancelar y cambiar sesión, no acredita entrega | job-inspection-integration.test.ts |
| Actividad /asen-job-inspect | F trabajo propio/ajeno/ausente, salida acotada, no detener/repetir | job-inspection-integration.test.ts |
| Cambios /asen-changes-view | F diff Git temporal, navegar/cancelar, Git no cambia | changes-view-isolation.test.ts |
| Cambios /asen-changes | F/A lista, argumentos, resolve interceptado, confirmación nunca real | t10-public-workspace-actions.test.ts |
| Revisión /asen-review | F/A ayuda, cancelar, fallo y desacuerdo con revisores dobles; no aplicar | ordinary-review-command-ui.test.ts, ordinary-review-workspace-flow.test.ts |
| Revisión /asen-accept-review | F/A ID inválido, sin UI/confirmación, evidencia caducada/candidato cambiado, caso elegible efímero | e3-verificacion-proporcional-runtime.test.ts, review-acceptance-receipt.test.ts |
| Ajustes /asen-profiles | F/A sesión distinto de default, editar/restaurar global/proyecto, cancelar no escribe | profile-selection.test.ts, profile-persona-native-access.test.ts, p10-fallback-editor.test.ts |
| Ajustes /asen-persona | F/A lectura/edición/cancelar, persistir sólo en home temporal | persona.test.ts, profile-persona-native-access.test.ts |
| Ajustes /asen-mode | C/A status; rechazo sin UI y default vs sesión con dobles, nunca activar Auto/YOLO real | permission-modes.test.ts |
| Ajustes /asen-yolo | C/A status, entrada inválida, cancelación con política simulada | permission-modes.test.ts |
| Ajustes /asen-customize | F/A header/surface/preset, elegir/cancelar, scope visual ≠ autoridad | t11-appearance-command.test.ts, t11-chrome-command.test.ts; regresión de acceso, cancelación, modo no interactivo y sesión caducada en keymaps.test.ts |
| Ajustes /asen-language | F estado, entrada inválida, cambio sólo home temporal | language-command.test.ts |
| Ajustes /asen-banner | C explica que no existe preferencia propia, no cambia estado | primer contrato público en nocturno-command-entrypoints.test.ts |
| Ajustes /asen-presentation | C/F status, compact/complete, inválido y persistencia en home temporal | primer contrato público en nocturno-command-entrypoints.test.ts |
| Datos locales /asen-memory | F/A status/search dentro de proyecto, olvidar sólo fixture y confirmar simulado | pi-memory-integration.test.ts, memory-search-context.test.ts |
| Datos locales /asen-usage | C/F/A status/preview y consentimiento/borrado sólo efímeros | history-usage.test.ts |
| Datos locales /asen-telemetry | C informativo, indica /asen-usage, no lee estado vivo ni cambia consent. | primer contrato público en nocturno-command-entrypoints.test.ts |
| Diagnóstico /asen-status | C/F modelo/contexto desconocido, alertas y costes no inventados | extension-runtime-commands.test.ts, panel-observation-integration.test.ts |
| Diagnóstico /asen-doctor | C/F diagnóstico local saneado, no reparar | status-doctor.test.ts |
| Diagnóstico /asen-integrations | C/F presencia, vacío y fuente caída; presencia no prueba conexión | integrations-narrow-command.test.ts, integrations-panel.test.ts |
| Diagnóstico /asen-stats | F registros propios y ajenos, rango/grupos y corrupto/no disponible | pi-history-stats.test.ts |
| Diagnóstico /asen-flow-metrics | F sesión e hijos observados, desconocido no es 0, duración/tokens no son factura | asen-d-flow-usage.test.ts |
| Diagnóstico /asen-research-probe | K ayuda sin URL y entrada inválida sin petición, fetch interceptado | research-probe-help.test.ts |
| Diagnóstico /asen-authority-status | K/F ausente por defecto, disponible sólo cargando extensión opcional en fixture; no emitir autoridad | pi-authority.test.ts, pi-authority-temp-load.test.ts |
| Capacidades /asen-skill-registry | F regeneración sólo en raíz temporal; verificar destinos, no cargar skills/modelos | skill-registry-extension.test.ts, skill-registry-contract.test.ts |

## Recorridos de pantalla comprobados

La [última matriz verde anterior a esta ampliación](https://github.com/asenbanskaliev/ASEN/actions/runs/48744892479) corresponde a `27073a3d` en Linux, macOS y Windows. Para atribuir los recorridos añadidos a un candidato posterior, comprobar sus recibos en el SHA de su ejecución. Las entradas públicas reutilizan estas páginas:

| Página en Pi 1.8 a pantalla completa | Entradas de consulta | Qué falta |
|---|---|---|
| Plan | `/asen-panel todos`, Panel → Tareas | Probar más planes vacíos, parciales y con dependencias en los tres sistemas. |
| Actividad | `/asen-panel agents\|jobs`, Panel → Agentes o Trabajos | No equivale a ejecutar los demás comandos de inspección ni a observar un proveedor. |
| Revisión | `/asen-panel review`, Panel → Revisión | Aceptar y corregir mantienen sus propios controles y evidencia. |
| Cambios | `/asen-changes-view`, Panel → Cambios | No equivale a validar mutaciones ni a aprobar cambios. |
| Integraciones | `/asen-integrations` y Panel → Integraciones | La vista de inventario no verifica conectividad. |
| Perfiles | `/asen-profiles` y Panel → Editar perfiles | Faltan los diálogos especializados y su prueba en todos los tamaños. |

La nueva prueba `scripts/nocturno-command-queries-pty.mjs` añade un solo anfitrión Pi 1.8 exacto y exige salida visible para **27 invocaciones de 23 comandos públicos**:

- Ayuda e inventario: `/asen-help asen-status`, `/asen-help zz-no-existe` y `/asen-commands asen-help`.
- Diagnóstico y preferencias en consulta: `/asen-status`, `/asen-doctor`, `/asen-banner`, `/asen-presentation status` y `/asen-telemetry`.
- Trabajo local: `/asen-todos`, `/asen-todos history` y `/asen-continue`. Separa activos, archivo y otra sesión; la reanudación no se inicia y las canceladas no son pendientes.
- `/asen-palette` busca y presenta un comando centinela sin ejecutarlo; Escape devuelve el editor. En Pi 1.8 de pantalla completa con Grafito, la Paleta cubre cabecera, chat y editor; en otros anfitriones conserva el diálogo anterior.
- Estado sin cambios: `/asen`, `/asen-mode status`, `/asen-yolo status` y `/asen-language show`. Consultar el propio estado no activa un modo ni altera el valor guardado.
- Datos y métricas observadas: `/asen-usage telemetry preview`, `/asen-stats --by-day` y `/asen-flow-metrics`. La vista previa no envía telemetría y los datos ausentes no se presentan como una factura.
- Carpetas Git aisladas: `/asen-worktrees` y `/asen-worktrees review` abren la consulta y la vista previa sin preparar lotes. La matriz exige ambos recorridos y verifica que volver no escribe.
- Límites de consulta: `/asen-changes` muestra Git limpio; `/asen-agent-inspect` y `/asen-job-inspect` rechazan un ID inexistente; `/asen-research-probe` sin URL muestra que no se ejecutó. No se prueba una petición externa.

### Recorridos con estado, no sólo apertura

- **Ajustes → Estilo de respuesta:** la explicación «Lo esencial sin jerga» se ve junto a «Sencillo» antes de elegir. Se llega a confirmación y se cancela sin guardar.
- **Ajustes → Permisos (42 columnas):** la vista distingue el alcance de sesión y marca Cancelar por defecto. Esc no aplica YOLO ni cambia el permiso predeterminado; se verifica que vuelve el editor, que acepta texto en la posición del cursor y que las preferencias conservan sus bytes.
- **Diario:** se abre, cierra y vuelve a abrir un aviso de transporte incierto de un agente terminal sembrado. No debe mostrar el aviso de otra sesión ni cambiar el diario. No es una prueba de salida del agente, entrega del aviso ni reinicio del proceso.

El oráculo usa Git y diarios efímeros y verifica bytes persistidos y estado Git intactos, cero ejecuciones del centinela y cero solicitudes de modelo. No prueba otros argumentos mutantes, diálogos especializados, consentimientos reales, ni los comandos ajenos a esta lista y a las páginas de la tabla. El resto de entradas sigue en la tabla superior como contrato o caso programado, no como prueba de Pi interactivo completada. Una página puede servir a más de un comando; una confirmación mutante no se elimina por abrir una ficha de consulta.

Orden óptimo: comprobar coincidencia catálogo ↔ registro público principal/opcional ↔ esta matriz, no contar tools/aliases/hints; comenzar por los cuatro handlers P0 y los atajos sin destino; parametrizar trazas sin efectos, luego hacer PTY Pi normal/fullscreen sólo para navegación segura y comprobar visualmente Nocturno. Separar contrato, ejecución real vía Pi y visual: ninguna demuestra automáticamente las otras. Correr los tests directos en entorno efímero, sin secretos ni modelos: node --import tsx --test tests/command-catalog.test.ts tests/extension-runtime-commands.test.ts.

### Variante Grafito: cambios y límites

- **Plan, Agentes y Trabajos:** Plan separa los bloqueos, la siguiente tarea sugerida y las cerradas; no confunde una dependencia cumplida con un permiso. Agentes prioriza incidencias del registro local observado. Trabajos previsualiza la salida retenida a partir de 100 columnas y la abre aparte en estrecho.
- **Perfiles y Revisión:** usar un perfil en la sesión, editarlo y hacerlo predeterminado son acciones distintas. El resumen de Revisión diferencia los dictámenes comparables del mismo candidato, las discrepancias declaradas y los resultados sin evidencia vinculada; no acepta resultados.
- **Ajustes, Integraciones, Paleta y Uso:** `/` filtra los ajustes y los inventarios visibles; la paleta ancha anticipa la descripción sin ejecutar; Uso separa sesión, contadores locales y cuenta del proveedor.
- **Alcance:** ejecutar una galería valida que sus vistas abren, son navegables y no modifican el proyecto ni llaman a modelos. No significa que todas implementen cada detalle del estudio, que se hayan ejercitado todos los efectos de los comandos en Pi o que los 30 objetivos estén aceptados.
- **Historial:** `/asen-history` y Datos → Historial ofrecen búsqueda del proyecto, resultados acotados, vista previa y recuperación literal al borrador vacío, sin enviar. El subcomando `select` y el atajo conservan el selector anterior y vuelven a verificar sesión, proyecto y borrador antes del pegado; no confirman un pegado fallido. El recibo nuevo de Pi 1.8 prueba navegación y recuperación, no el atajo ni el borrado.
- **Matriz de Pi:** un recorrido PTY fallido conserva su recibo y no detiene los recorridos independientes del mismo anfitrión. La matriz conserva el estado de fallo si falta una celda o si algún recorrido falla.
