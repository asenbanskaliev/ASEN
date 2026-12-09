# ASEN Nocturno

ASEN inicia con **ASEN-Nocturno** en Pi interactivo (normal o fullscreen) cuando no hay un tema elegido y Pi muestra su tema Sistema implícito. La activación inicial sólo afecta al proceso: ASEN no escribe la configuración de Pi. Si ya elegiste un tema, incluido **Sistema**, o llegas a ASEN con otro tema activo, se conserva. En RPC, JSON y print no se instala una apariencia de terminal.

En un paquete ASEN cargado por Pi, elige **ASEN-Nocturno** o **ASEN** en **/settings → Theme**. Esa elección explícita la guarda Pi con sus reglas. No cambia perfiles de agentes, modelos, permisos ni autorizaciones. Si estás desarrollando mediante una extensión suelta (`-e`), la apariencia inicial aún funciona, pero el catálogo de temas depende de los recursos que Pi haya cargado.

El azul lavanda señala el foco; verde, ámbar y rojo distinguen resultado correcto, atención y error. ASEN mantiene las marcas y textos de estado: el color no es el único indicador. No se fuerza el fondo de la aplicación de terminal; un carril configurado como transparente conserva esa preferencia.

## Bienvenida de sesión nueva

El primer corte presenta una bienvenida breve encima del editor en una sesión interactiva propia y con el historial verificablemente vacío, al usar el nuevo chat de Pi. No despacha las sugerencias ni sustituye los comandos. Un arranque ambiguo puede ser una sesión reanudada; no se muestra en ese caso. La navegación con botones y el lateral revisado son cortes posteriores.
