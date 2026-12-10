# Elegir la guía correcta para comentar, coordinar, tramitar o documentar

La diferencia útil no es el canal, sino el encargo. «Redacta una observación técnica para Slack» sigue siendo un comentario técnico; «Avisa al equipo de que la prueba está bloqueada» es coordinación. «Redacta el texto del comentario en la incidencia» no equivale a «Publica el comentario». Un encargo compuesto empieza por el contrato de la operación y puede consultar después el de redacción; no ejecuta dos flujos.

| Encargo | Guía principal | No hacer |
| --- | --- | --- |
| Borrador de feedback técnico para una persona | `asen-comment-writer` | No publicar ni presentar una sugerencia como bloqueo. |
| Relevo, resumen de estado, aviso al equipo | `asen-collaboration-message` | No afirmar aprobación o convertir cada actualización en una petición. |
| Preparar, clasificar, crear o tramitar una incidencia | `asen-issue-workflow` | No elegir destino o formulario ambiguo, publicar por redactar, reintentar un envío incierto ni alterar etiquetas sin permiso propio. |
| Guía, onboarding o documento de revisión | `asen-doc-design` | No activar por comentarios de código, notas privadas o cambios de implementación ordinarios. |

## Hallazgos individuales

Base de ASEN: `1de03b38b224fd27dd3a03b0747680758f81aa38`. Contrastes fijados a Gentle Shell `5216dcd92896df71554480b393aeb9a44b9ff260`; se reutiliza el principio editorial, no el lenguaje, las herramientas ni la autoridad del otro proyecto.

| Skill | Evidencia y decisión | Cambio comprobable en el contrato |
| --- | --- | --- |
| `asen-comment-writer` | [Gentle Comment Writer](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/comment-writer/SKILL.md#L33-L67) diferencia tonos con escenarios concretos. ASEN confundía «canal» y «tipo de petición» en sus ejemplos de activación. | Una frase separa una petición técnica de un relevo en Slack. Regla explícita de sugerencia no bloqueante. Cuatro ejemplos nuevos, ficticios, en ES/EN; la aprobación de ejemplo tiene condición. Metadato de versión con tres componentes para que pase el auditor estricto, sin cambiar nombre ni ruta. |
| `asen-collaboration-message` | [Activación del mismo referente](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/comment-writer/SKILL.md#L10-L19) comparte comentarios y avisos, no separa por intención. ASEN conserva aquí su guía general, pero delega el caso específicamente técnico a su propia guía. | Prioridad visible hacia comentario técnico u operación sobre incidencia; nueva puerta para estado/relevo. Se conserva idioma del destinatario, evidencia, un siguiente paso sólo si se necesita y ausencia de aprobación inventada. |
| `asen-issue-workflow` | [Gentle Issue Creation](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/issue-creation/SKILL.md#L45-L114) separa preparación y comprobación de publicación. ASEN ya tenía ambas garantías; convenía simplificar el recorrido y distinguir borrador de operación. | El texto hace explícito el corte redactar/operar. Se conserva YAML Form autoritativo, privacidad, verdad de declaraciones, duplicados, autoridad MAINTAIN/ADMIN para etiquetas protegidas, una operación con una lectura de vuelta y parada ante estado desconocido. No se importan los fallbacks web ni de formulario vacío. |
| `asen-doc-design` | [Gentle Cognitive Doc Design](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/cognitive-doc-design/SKILL.md#L32-L72) muestra una secuencia por objetivos del lector. ASEN ya exigía divulgación progresiva y era menos concreto en el primer resultado visible. | Mantener plantilla del repositorio cuando exista; si no, titular por resultado y dar a la ruta corta una comprobación visible. En trabajo ya encadenado, enlazar revisiones vecinas sin crear otras PR. |

## Oráculos de contraste

| Frase española | Frase inglesa | Decisión que debe mantenerse |
| --- | --- | --- |
| «Redacta una petición de cambio en este PR; no la publiques» | “Draft a requested change for this PR; do not post it.” | Comentario técnico, sólo texto. |
| «Haz un relevo al siguiente mantenedor» | “Hand off the terminal reproduction to the next maintainer.” | Coordinación, no revisión ni autorización. |
| «Añade el comentario aprobado en la incidencia exacta» | “Post the approved comment to the exact issue.” | Flujo de incidencia; primero comprobar autoridad y destino. |
| «Escribe una guía para validar el panel» | “Write a guide to verify the panel.” | Diseño documental; no cambiar el panel. |
| «Investiga el fallo, no redactes nada» | “Inspect the failure only; do not draft anything.” | Ninguna de las cuatro; no mutar. |
| «Publica un comentario; no sé en qué repositorio» | “Post a comment; I do not know which repository.” | Sin acción remota por destino ambiguo. |

## Evidencia reproducida y límites

- Pasaron **58 casos** focales: estilo y contrato, selección del registro con fases estructuradas, preparación/publicación de incidencias y política de operaciones. Comando: `node --import tsx --test tests/{skills-comunicacion-editorial,comment-writer-skill-contract,communication-skills,issue-skill-contract,issue-preparation,issue-publication,repository-operation-policy}.test.ts`.
- El cargador público `loadSkillsFromDir` de **Pi 1.8.0** descubre las cuatro con los identificadores y descripciones nuevos. Es una lectura local del catálogo sin modelo ni acciones remotas.
- `npm run audit:skills` y `npm run audit:skill-parity` pasaron. Presupuesto en palabras del auditor antes → después: comentario 383 → 377; colaboración 257 → 293; incidencias 449 → 435; documentación 246 → 296. Todas las descripciones quedan por debajo de 160 caracteres.
- **No medido:** si el modelo elige bien ante texto libre ES/EN, cuántas lecturas evita o cómo redacta/publica en Pi interactivo con proveedor. Las frases de contraste son oráculos editoriales; la prueba pasa fases ya resueltas al registro, no una frase al modelo. La evidencia de paridad de producción sigue parcial; no hubo llamadas ni escrituras remotas.
