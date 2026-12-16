# Continuidad tras caída y salida reciente en Actividad

Base de contraste: `6fda7e6bebdb9cbeb67cabdf9a1c65dfbc75ae1a`. Los experimentos usan datos y procesos de prueba, sin proveedores ni dependencias externas nuevas.

- **Caída dura:** el padre registró un trabajo, lanzó un proceso Node de prueba y recibió una señal de arranque del hijo. Se terminó el padre por SIGKILL en POSIX. La primera reapertura mostró una única fila histórica «Interrumpido», sin resultado ni aviso; después el hijo de prueba terminó, y la segunda reapertura mantuvo el mismo estado y diario, sin relanzar ni asumir éxito. El experimento complementa los casos de corte durante envío y reapertura de avisos ya existentes. No es un cierre de un turno real de Pi con proveedor y no acredita recuperación del resultado no persistido.
- **Salida retenida:** se presenta primero la línea más reciente en Actividad → Trabajos, después del estado y procedencia, con hasta diez líneas y sin ocultar el código de salida. Comparación de renderizado con el mismo ejemplo de once líneas: a 42×9, 14 gestos → 1; a 105×14, 8 → 0 en la vista previa. La prueba terminal usa el diario local de ejemplo y chequea que consultarlo no lo modifica. No se añaden sondeos, comandos de control, nuevas fuentes ni acciones automáticas.
- **Refresco por señal terminal:** el prototipo en memoria redujo 50 señales coincidentes a dos lecturas (inicial y confirmación de estado) y una publicación vigente. No se integra mientras falte comprobar la vista real durante completado, cambio de sesión y cierre. No reenvía avisos inciertos ni prueba entrega.
- **Aparcar procesos:** se descarta para este corredor. ASEN abre y cierra su hijo por ejecución: los bancos previos de tareas con protocolo sintético registraron cero PID observados activos tras cerrar. Mantener una sesión activa o una autorización antigua no aporta ahorro demostrado. La evidencia de un hijo que queda huérfano al morir abruptamente el padre no es un proceso ocioso reutilizable y no se extrapola a toda ejecución.

No se eleva ningún objetivo de aceptación ni resultado de modelos por estos ensayos.

La matriz Pi 1.8 del corte anterior rechazó en los tres sistemas el recibo de Ajustes: el recorrido ya emitía el hito de diagnóstico y la lista exacta de admisión aún no lo incluía. Se exige ahora el nuevo hito, sin retirar los anteriores ni cambiar el recorrido.
