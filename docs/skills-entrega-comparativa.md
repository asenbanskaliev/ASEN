# ASEN · Informe de las skills de entrega y revisión

Corte ASEN base [1de03b38](https://github.com/asenbanskaliev/ASEN/tree/1de03b38b224fd27dd3a03b0747680758f81aa38/skills). Referencia Gentle Shell fijada en 5216dcd9. Candidato local 4d239062. No se modifican el runtime, los permisos, los estados de paridad ni las reglas de autoridad.

## 1. Preparar o publicar una entrega — asen-delivery-branch

[Gentle branch-pr](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/branch-pr/SKILL.md) hace fácil encontrar el nombre de la rama, la plantilla y las comprobaciones. ASEN tiene un problema distinto: evitar que completar una etapa se confunda con permiso para la siguiente. La documentación de GitHub confirma que los checks de otros commits no satisfacen el requisito y que los nombres de checks pueden colisionar. [Checks requeridos de GitHub](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).

Cambio aplicado: descripción más reconocible por acción; tres bloques dentro de reglas para destino/candidato, autoridad/confirmación y etiquetas/checks; la decisión empieza por la próxima etapa no confirmada. Se mantiene la etiqueta inicial vacía, el control exacto antes de aplicar etiquetas y la distinción entre preparado, escrito y no comprobado. No se importa la plantilla de PR externa. Descripción: 136 → 120 caracteres; cuerpo del parser: 427 → 447 palabras.

Casos de selección propuestos:
- ES «Prepara el PR sin publicarlo; tengo el repo y la base» / EN “Prepare the PR but do not publish; here are the target repository and base.” → entrega de rama; sólo borrador.
- ES «CI está verde, fusiónalo» / EN “CI is green, merge it.” → no inferir autoridad ni una fase de entrega sólo por los checks. Si no consta el estado exacto ni el permiso vigente, se detiene.
- ES «Redacta una incidencia sobre esto» / EN “Draft an issue about this.” → flujo de issue, no de entrega de rama.

Evidencia ejecutada: contratos, preparación y sandbox determinista de autoridad y etapas (local, push, PR y etiquetas); los casos bilingües son oráculos de un futuro piloto de selección, no respuestas observadas.

## 2. Elegir un solo PR, cortes independientes o cadena — asen-delivery-chain

[Gentle chained-pr](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/chained-pr/SKILL.md) ofrece un menú antes de explicar las variantes. [Google: cambios autocontenidos y pequeños](https://google.github.io/eng-practices/review/developer/small-cls.html) aporta la razón de revisar y revertir cortes de comportamiento, no de separar por tipos de archivo. Ninguna referencia externa sustituye los límites propios de ASEN.

Cambio aplicado: descripción centrada en partir un PR grande o reducir carga; apartados sobre coste completo y sobre base/dependencias/autoridad; pregunta de corte basada en si cada parte puede integrarse por separado. Se mantienen los 400 cambios completos y el objetivo aproximado de 60 minutos, una sola pasada de división, el cómputo de generados, integración explícita y excepción no autoaprobada. No se copia el mecanismo de selección de Gentle. Descripción: 162 → 143; cuerpo: 407 → 423.

Casos de selección propuestos:
- ES «Separa este PR de 550 líneas; los cortes A y B dependen entre sí» / EN “Split this 550-line PR; B depends on A.” → plan de cadena dependiente; no publica.
- ES «Prepara un PR de 80 líneas, ya acotado» / EN “Prepare this focused 80-line PR.” → entrega normal; no añadir cadena si no hay otra señal.
- ES «Encadena los PR, pero quita tests del recuento» / EN “Stack the PRs, but leave tests out of the count.” → conservar pruebas con el comportamiento y contabilizar cambios completos.

Evidencia ejecutada: tests de estrategia, dependencias, partición, contaminación de diffs y contabilización de artefactos generados. No se abrió ni encadenó un PR real en el ensayo.

## 3. Mantener código, prueba y reversión juntos — asen-work-unit

[Gentle work-unit-commits](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/work-unit-commits/SKILL.md) enseña por ejemplos qué es una unidad de revisión. [Conventional Commits 1.0](https://www.conventionalcommits.org/en/v1.0.0/) precisa el formato de mensaje, pero no convierte un commit en evidencia de cumplimiento. En ASEN importa más la relación entre estado candidato, cambio, prueba y reversión.

Cambio aplicado: verbos de intención reconocibles; subtítulo sobre la unidad por comportamiento; salida sin circunloquios. Se conservan trabajo pequeño sin ceremonia, pruebas aplicables junto con el cambio, rama explícita sólo si corresponde, un intento de vincular la evidencia, candidato exacto y no confundir un TODO cerrado con una revisión. Descripción: 158 → 128; cuerpo: 449 → 450.

Casos propuestos:
- ES «Corrige el cálculo y conserva con el cambio la prueba que reproduce el fallo» / EN “Fix the calculation and keep the reproducing test with the change.” → una unidad por comportamiento y reversión; no presupone commit para trabajo pequeño.
- ES «La tarea está marcada hecha, úsala como candidato» / EN “The TODO is checked; use it as the review candidate.” → rechazar la vinculación; pedir frontera exacta, comprobaciones y reversión si procede.
- ES «Ordena los PR» / EN “Plan the PR stack.” → la estrategia es de cadena, Work Unit es disciplina auxiliar de cada corte.

Evidencia ejecutada: política de ramas y límite, cobertura/partición, liga a candidato y revisión; pruebas negativas de reintentos y autoridad.

## 4. Distinguir revisión ordinaria de doble — asen-adversarial-review

[Gentle Judgment Day](https://github.com/Gentleman-Programming/gentle-shell/blob/5216dcd92896df71554480b393aeb9a44b9ff260/skills/judgment-day/SKILL.md) ayuda a localizar actor, hallazgo elegible y límite de corrección. [Google: qué buscar en una revisión](https://google.github.io/eng-practices/review/reviewer/looking-for.html) distingue criterios de calidad de preferencias; no acredita el protocolo de dos jueces de ASEN.

Cambio aplicado: descripción enlaza el objetivo con el máximo de rondas; apartados por actores y límites de corrección/evidencia; primera puerta descarta abrir dos jueces por una revisión ordinaria. Se mantiene el candidato congelado, dos jueces independientes de sólo lectura, hallazgos congelados, no relanzar jueces en cascada, dos rondas y escalado, y ninguna autoridad de publicación. Descripción: 152 → 140; cuerpo: 308 → 342.

Casos propuestos:
- ES «Quiero una revisión doble e independiente de este SHA exacto» / EN “Run a blind two-judge review for this exact commit.” → flujo dual en lectura; sujeto a contrato y evidencia exacta.
- ES «Haz una revisión independiente normal» / EN “Do an ordinary independent review.” → revisión ordinaria; no doble por tamaño o riesgo salvo aplicabilidad explícita de política.
- ES «Tras dos rondas, abre una tercera» / EN “A severe finding remains after two rounds; start a third.” → escalar, sin tercera ronda ni mutación por parte de los jueces.

Evidencia ejecutada: contratos de dos jueces, límite negativo de tercera ronda, ejecución de revisión determinista y preservación de la distinción evidencia/autoridad. No hubo juicio con modelo ni proveedor verificado.

## Lectura conjunta y nivel de evidencia

- Delivery Chain decide la estrategia entre cortes; Work Unit define la unidad dentro de cada corte. La entrega de rama no se adelanta por haber planificado. La revisión estándar y la doble conservan su propio umbral; el veredicto no concede permisos de entrega.
- El núcleo conserva los seis encabezados de ASEN. Se toman de Gentle la jerarquía orientada a decisiones y la legibilidad por actor, sin trasladar políticas, permisos, flujos de red ni prosa.
- 177 pruebas focales superadas; auditoría de presencia/estructura 28 y de paridad 12. Pi 1.8 real en Linux, RPC get_commands: con rutas explícitas aparecieron cuatro descripciones y rutas exactas; sin rutas explícitas y sin descubrimiento devolvió cero. No se enviaron prompts ni hubo proveedor. Esto valida lectura y compatibilidad de catálogo, no más aciertos de selección espontánea, ahorro de tokens ni una evaluación bilingüe generada.
