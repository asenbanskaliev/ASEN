# P04 — Aceptación nativa de recuperación

Estado: aceptación técnica del alcance P04 acreditada; consolidación y validación del candidato conjunto pendientes. Decisión expresa del propietario de 2026-11-30: la prueba humana adicional deja de ser requisito de cierre. No se afirma consentimiento humano ni se modifican los permisos de producción. Este protocolo complementa `coordination/megatandas.json`.

## Evidencias ya obtenidas

- PR #166, SHA `04c1bd574193cfebd7f7457c410598a300347387`, ejecución 46262484444, trabajo 141345073863: Pi 1.6.0 TUI Windows, primer diálogo sin responder, cierre forzado y Job vacío; dos reaperturas del mismo plan 2+1; tarea sintética interrumpida con bytes conservados; registro de Writer sintético vinculado, agente interrumpido y tarea bloqueada; sin resultado inventado, sin redespacho, sin consentimiento humano.
- CI rápida y CodeRabbit correctos para ese SHA; cero hilos abiertos. CI completa y Release Gate omitidos en la PR borrador. Este antecedente no acredita por sí solo el cierre.

## P04-5: matriz de regresión

El flujo P04 ejecuta en Windows y Linux las pruebas existentes de recuperación negativa, supervisores concurrentes, reservas exactas, cadena de intentos, preparación de worktrees, reconciliación, inspección Git y partición 2+1. Ninguna credencial de proveedor es requerida ni se concede consentimiento real. Registrar SHA, ejecución, trabajo, totales y omisiones justificadas por plataforma. No tomar estos resultados como prueba de inferencia real.

## P04-4: protocolo humano histórico (no ejecutado, no bloqueante)

**Lanzamiento retirado.** El procedimiento de abajo se conserva exclusivamente como antecedente. El lanzador actual permite preparar e inspeccionar sin inferencia, pero rechaza `abrir` y `reabrir`; no carga extensiones temporales con credenciales. Cualquier futuro ensayo requerirá un diseño revisado y autorización nueva. No ejecutar el procedimiento histórico.

Condiciones previas obligatorias:

- Candidato exacto revisado, limpio, con Pi 1.6.0 y dependencias fijadas. Usar un proyecto Git desechable fuera del árbol de ASEN y un directorio privado de prueba independiente, no el estado de un usuario existente.
- Confirmar a.txt, b.txt y c.txt y las habilidades necesarias en un commit inicial con estado Git limpio. Después, guardar HEAD, estado Git y bytes. No usar la rama main de ASEN, rutas de producción ni datos personales.
- Modelo elegido por el propietario, autenticación válida y presupuesto explícito antes de cualquier llamada. No copiar credenciales OAuth, incluir secretos en informes, asumir gratuidad ni habilitar reintentos automáticos. Si no hay un modelo autorizado, detenerse antes del Writer.
- El operador humano responde personalmente a cada diálogo nativo. Ningún script, prueba, comentario de GitHub o autorización anterior se considera respuesta al diálogo.

### Lanzador local (sin inferencia automática)

En una copia limpia del candidato exacto, instalar con `npm ci --ignore-scripts --no-audit --no-fund`. Ejecutar:

```powershell
node --import tsx scripts/p04-ensayo-humano.mjs preparar (git rev-parse HEAD) nvidia/nemotron-3.5-lightning-30b-a3b
```

Sustituir el modelo si el propietario elige otro NVIDIA disponible en Pi. La preparación crea una carpeta temporal aislada, repositorio, configuración Pi sin reintentos y orden `/asen-plan`; no ejecuta agentes. Revisar modelo y presupuesto. Las antiguas órdenes `abrir` y `reabrir` quedan retiradas. No configurar credenciales para este lanzador. El marcador inicial de sesión es de preparación, no una inferencia ni permiso. El lanzador no mata procesos ni contesta diálogos. El operador debe controlar y verificar el árbol del ensayo antes de interrumpirlo y antes de cada reapertura.

La preparación valida con el planificador real el grafo de dos raíces y una sucesora y guarda `preview.json`, sin persistir tareas ni dar permisos. La CI ejecuta `verificar-preparacion` sin proveedor ni Pi interactivo y comprueba cuatro grafos inválidos. No es el ensayo real.

### Secuencia

1. Abrir Pi TUI real con ASEN desde el proyecto desechable. Conservar la ruta del archivo de sesión mediante la API pública o el estado visible de Pi.
2. Revisar `preview.json` antes de introducir `/asen-plan` con los siguientes hechos exactos (en una sola línea JSON). El identificador es obligatorio. Durante el primer diálogo de preparación, sin responder todavía, usar la orden `inspeccionar` impresa por el lanzador desde una segunda terminal. Lee el diario persistido sin modificarlo y exige dos raíces independientes y una sucesora dependiente de ambas, con las tres tareas todavía planificadas. Si falla, denegar el diálogo. `/asen-task-agents` permite inspeccionar la sesión cuando Pi no está ocupado; el resultado final de `/asen-plan` llega después de las confirmaciones y no debe utilizarse como comprobación previa:

```json
{
  "taskIdentity": "p04-human-2-plus-1",
  "instruction": "Completar a.txt y b.txt de forma independiente; después integrar c.txt",
  "intent": "implementation",
  "scope": {
    "kind": "known",
    "expectedPaths": [
      "a.txt",
      "b.txt",
      "c.txt"
    ]
  },
  "writes": [
    {
      "path": "a.txt",
      "changeKind": "documentation"
    },
    {
      "path": "b.txt",
      "changeKind": "documentation"
    },
    {
      "path": "c.txt",
      "changeKind": "documentation"
    }
  ],
  "riskOperations": [],
  "session": {
    "estimatedMinutes": 120,
    "continuation": false
  },
  "testing": {
    "kind": "required"
  },
  "review": {
    "kind": "none",
    "estimatedMinutes": 0
  },
  "unresolvedDecisions": [],
  "taskUnits": [
    {
      "id": "a",
      "objective": "Modificar solo a.txt con el valor de prueba A",
      "estimatedMinutes": 40,
      "dependsOn": [],
      "writePaths": [
        "a.txt"
      ]
    },
    {
      "id": "b",
      "objective": "Modificar solo b.txt con el valor de prueba B",
      "estimatedMinutes": 40,
      "dependsOn": [],
      "writePaths": [
        "b.txt"
      ]
    },
    {
      "id": "c",
      "objective": "Integrar solo c.txt tras revisar A y B",
      "estimatedMinutes": 40,
      "dependsOn": [
        "a",
        "b"
      ],
      "writePaths": [
        "c.txt"
      ]
    }
  ]
}
```

3. Confirmar personalmente, si se aprueba el alcance, la preparación de worktrees y después las sesiones hijas. Inspeccionar rutas, SHA y modelo exactos antes de cada autorización de escritura. Si falta una condición, denegar y registrar el bloqueo.
4. Antes de la interrupción, acreditar que al menos un Writer real está activo, con identidad y enlace guardados, proceso hijo real y edición parcial observable en su worktree autorizado. Si todos terminan antes, registrar caso no observado; no inventar una escritura parcial ni repetir inferencia sin consentimiento y presupuesto nuevos.
5. Interrumpir únicamente los procesos del ensayo identificados y aislados, no otros procesos Pi ni el ordenador. Conservar worktrees, sesión y diarios. Verificar terminación de los hijos y ausencia de procesos residuales. No borrar ni fusionar.
6. Abrir la misma sesión Pi (mismo archivo, proyecto y estado privado) sin dar una nueva orden de ejecución. Verificar que el agente activo se recupera como interrumpido, el Todo queda bloqueado para revisión, los resultados ya terminados y los bytes parciales se conservan. Una tarea dependiente no puede iniciarse por un resultado incierto.
7. Volver a abrir la misma sesión una segunda vez. Comparar identificadores, enlaces, estados y eventos; exigir cero nuevas ejecuciones y cero eventos de recuperación duplicados. Intentar solo operaciones de inspección; cualquier continuación de escritura exige una nueva autorización humana y revalidación del candidato.
8. Si se requiere probar el rechazo tras un cambio de HEAD, hacerlo exclusivamente en otra copia desechable, sin autorizar integración o Writer. El caso de rechazo no acredita una integración exitosa.

## Criterio de cierre

Registrar candidato SHA, versiones, identidad del proyecto/sesión, modelos realmente observados y límites autorizados, estados de tareas/agentes antes y después, hashes de archivos parciales y de resultados terminados, enlaces/recibos, observación de procesos, decisiones humanas y ausencia de redespacho. Los datos compartidos deben excluir rutas privadas, credenciales y mensajes sensibles. Separar el ensayo de Writer real de cualquier preparación sintética; una captura o un informe sin vínculo a la ejecución no basta.

La aceptación de alcance P04 usa la evidencia real #168 y la TUI instrumentada #167, sin exigir el protocolo humano opcional. Para cerrar la integración se requiere matriz sin proveedor, revisión independiente, CI y Release Gate del nuevo candidato exacto. Los permisos de Pi siguen siendo obligatorios en producción. No fusionar main.
