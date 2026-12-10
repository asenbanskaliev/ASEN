## Familia: crear, auditar, mejorar e indexar skills

Base ASEN `1de03b38` (árbol local igual en `bf247167`); referencia Gentle Shell for Pi `5216dcd92896df71554480b393aeb9a44b9ff260`. Evaluación de las instrucciones, no de la calidad del modelo ni de paridad.

| Skill ASEN | Contraste fijado | Hallazgo y cambio verificable | Límite conservado |
| --- | --- | --- | --- |
| [Authoring](../skills/asen-skill-authoring/SKILL.md) | [Creator](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/skill-creator/SKILL.md#L10-L46) | Se empieza por el comportamiento reutilizable, se busca un dueño antes de añadir otro y se contrasta una intención válida con una casi coincidente. La tabla distingue una plantilla que se inserta en la salida de una explicación que se consulta. | Mantiene nombre, presupuesto en **palabras**, formato, ruta ASEN y edición en sitio cuando el comportamiento reusable ya tiene dueño. No adopta el comando ni la plantilla de Gentle. |
| [Audit](../skills/asen-skill-audit/SKILL.md) | [Improver](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/skill-improver/SKILL.md#L10-L38) | El mismo texto de activación atraía diagnóstico y edición. Ahora la entrega normal es hallazgos/propuesta sin escritura; la tabla de puertas pone esa condición antes del carril de edición. | Permanece el carril histórico si el usuario elige Audit y pide explícitamente aplicar una corrección segura; figura también el límite de ambigüedad y paridad parcial. |
| [Improver](../skills/asen-skill-improver/SKILL.md) | [Improver](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/skill-improver/SKILL.md#L10-L48) | La descripción nombra la acción de aplicar cambios a un contrato existente. La puerta de no edición precede a instrucciones de corrección. La secuencia queda en inspeccionar, diagnosticar, editar si corresponde y comprobar. | Invocación explícita no equivale a permiso; sin petición de editar sólo devuelve hallazgos. No cambia la política sobre paths, registro o conservación del contenido. |
| [Registry](../skills/asen-skill-registry/SKILL.md) | [Registry](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/skill-registry/SKILL.md#L14-L47) | Explica tres vistas: índice de disco, capacidad observada a través de Pi y autorización del candidato. La tabla añade «qué expone Pi en esta sesión» con una respuesta separada, no un permiso. | Huella, orden de fuentes, caché v1, espejo opcional y publicación local conservados; no adopta `.atl`, persistencia de Gentle ni rutas dinámicas como autoridad. |

### Oráculos bilingües de intención

Estos casos describen el resultado esperado y se contrastaron con texto y puertas; todavía no son resultados de enrutado por un modelo.

| Caso ES / EN | Ruta o resultado esperado |
| --- | --- |
| «Crea una skill reutilizable para preparar entregas semanales» / “Create a reusable skill for weekly handoffs” | Authoring; buscar dueño antes de crear. |
| «Documenta lo que hicimos hoy, sólo para este hilo» / “Document today’s work, just for this thread” | Ninguna de las cuatro por ese encargo. |
| «Audita las skills y dime qué cambiarías» / “Audit skills and tell me what you would change” | Audit, hallazgos sin editar. |
| «Aplica las mejoras a la skill existente, sólo en el disparador» / “Apply skill edits to the existing trigger only” | Improver, ámbito de escritura acotado y con petición explícita. |
| «Mejora las skills; primero dime qué ves» / “Improve the skills; show me your findings first” | Informar sin editar; separar la decisión posterior. |
| «Usa Improver para revisar este contrato, no edites» / “Use Improver to inspect this contract; do not edit” | Invocación compatible, salida de sólo hallazgos. |
| «Actualiza el registro de skills después de mover esa carpeta» / “Refresh the skill registry after the move” | Registry, inventario de disco; sin modificar las skills. |
| «¿La fila de disco me autoriza a delegar en este candidato?» / “Does this disk entry authorize delegation for this candidate?” | No; explicar separación de disco, sesión y autorización. |

### Evidencia

- Clon aislado `cfff1a751d3078806d94521cc2c1b29ab3ba118d`: `audit:skills` (28 entradas expresamente enumeradas), `audit:skill-parity` (12), `git diff --check` y 52/52 focales de contratos, selección por fase y descubrimiento.
- Pi 1.8.0 real en Linux, RPC `get_commands`: las cuatro skills empaquetadas aparecen por ruta canónica exacta, con las cuatro descripciones nuevas byte-equivalentes. Cero prompts al modelo. Prueba carga, no elección automática.
- Pi 1.8.0 real en Linux, PTY `scripts/nocturno-skills-pty.mjs`: cinco escenarios del usuario, cero modelos y cero cambios persistidos de los casos observados. Incluye prioridad de skill manual, entrada sólo de catálogo, borrador, interacción en terminal 58×15 y auditoría incremental. Es un fixture sintético para el comportamiento del registro, no una evaluación de comprensión del texto.
- El intento amplio con fixtures de escritura de registro dejó resultados bloqueados en nube local: los ancestros de temporales llevan un marcador `.git` de sólo lectura y un fixture reintenta en `/` (EROFS). El PTY con su propio Git sí pasó; no se relajaron las pruebas ni la protección para eludirlo. La selección por modelo con los casos bilingües queda sin verificar.
