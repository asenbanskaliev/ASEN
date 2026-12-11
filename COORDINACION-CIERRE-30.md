# ASEN — Coordinación del cierre de 30 objetivos

Corte de referencia `96a672b3814652855f1801de34a43afdca075b67`, PR #192. Integración y operaciones de rama en serie; no se modifica `main`.

| Frente | Responsabilidad |
|---|---|
| A | R4: arnés Writer con primario local 429 y comprobación de recuperación. |
| B | R3: ciclo de corrección y separación de propuesta, plan aprobado y consentimiento Writer. |
| C | R5/R6: comparativa y compatibilidad Pi; diagnóstico y corrección de la admisión de la matriz. |
| D | Verificación de los 16 hilos CodeRabbit y regresiones defensivas. |
| E | Matriz, traspaso, evidencias y criterios de E4/F. |
| Integración | Reunir cambios sin colisiones y verificar CI, Release Gate y revisión independiente en el mismo SHA. |

Cadena verificada: #115 `ca0ff94` → base `3cc04a4`, #163 `39cbe31` → `ca0ff94`, #179 `30836b9` → `39cbe31`, #192 `96a672b` → `30836b9`. Cada PR admite fusión por separado según GitHub; no se ha verificado el resultado conjunto ni se solicita fusionar.

**E4:** misma tarea y fixture, rúbrica prefijada, versiones fijadas y tres repeticiones por variante. Registrar por ejecución resultado, fallo/omisión, latencia, tokens, calidad y coste observado o `unknown`. No inferir gratuidad por falta de medición.

**F:** auditoría automatizada independiente de SHA y artefactos, alcance, durabilidad e hilos abiertos; CodeRabbit constituye una evidencia separada. No equivale a auditoría, consentimiento ni aceptación humana. No cambiar las guardas `humanGrantVerified` / `humanAcceptanceVerified` para atribuir esos actos a una auditoría automatizada.

NVIDIA sólo mediante GitHub Secrets y sin gasto adicional acreditado. R18/R22/R23 no se repiten ni se amplía lo que cubren. E4/F siguen sin ejecutar; `globalFull:false`.

## Preparación paralela (sin mover el corte anterior)

- [Registro de evidencias 18+12](docs/registro-evidencias-30.md): conserva SHA, ejecución y alcance sin subir estados.
- R3: `src/review/fix-run-consent.ts` verifica una firma de planificación o de Writer contra el ámbito que conoce el anfitrión. Es un contrato aislado; no concede autoridad. Falta diario persistente, integración con el despacho canónico y ejecución real bajo el nuevo contrato.
- [R4 híbrido](docs/ensayo-r4-nvidia-preparacion.md): requisitos de pasarela y verificación de coste. No ejecutado.
- [Preparación offline R5/R6](docs/ensayos-r5-r6.md): plan y límites verificables sin enviar datos ni abrir credenciales. No constituye aceptación E4/F.

## Tanda de uso diario y evidencia · 11/12/2026

Integración en el PR #201, con base `d54e785ad631296eef7bab0b3337979f1eae222a`. No se usa ni modifica `main`.

| Línea | Resultado local de la tanda | Límite |
|---|---|---|
| Inicio | `/asen-help inicio` abre una página opaca en Grafito para una sesión nueva; prepara texto en el editor vacío sin enviarlo ni cambiar ajustes. | Un modelo seleccionado no acredita conexión. |
| Cuestionario | La selección múltiple en Pi 1.8/Grafito exige confirmar; Esc y timeout descartan las marcas. El recorrido RPC no cambia. | Elección única y respuesta libre mantienen su vista nativa. |
| Tareas | Motivos y dependientes observados, estados de revisión y cierres separados. | Dependencias no son subtareas; el almacén no acredita padre/hijo. |
| Instalación | Guía para añadir ASEN como paquete de Pi; vista local de consentimiento en español, programa y datos diferenciados, Cancelar con foco. | Aceptar no acredita la instalación. No se publica en npm. |
| R5/E4 | El comparador bloquea todas las repeticiones de un escenario si difieren fixture, oráculo o ambiente efectivo, aunque cada par coincida por separado. | Sólo clasifica recibos declarados, no autentica ni crea evidencias. |

Corte técnico local: 161 pruebas focales, tipado, pin de autoridad, ciclos y recorridos de Primer mensaje/Cuestionario en Pi 1.8 real en Linux, a 42 y 58 columnas y sin proveedores. Revisión automatizada separada de riesgos de instalación, inicio, Tareas, cuestionario y comparador. No equivale a auditoría humana ni cierra F.

La simulación E3 sobre el árbol base observó dos fallos y dos aprobaciones después de una corrección simulada, sin un Writer de modelo. El [E3 histórico](https://github.com/asenbanskaliev/ASEN/actions/runs/45491178357/job/138789597796) sí probó dos modelos y una escritura en un caso controlado e informó coste no verificado; no se atribuye al candidato ni convierte una autorización de fixture en autorización real. Quedan el linaje por hallazgo en la ruta Todo, la pasarela R4 real y la admisión de la cuenta gratuita exacta, y los ensayos R5/R6 (60 ejecuciones comparativas como máximo y 12 celdas con modelo) y E4/F. Precios, máximos de solicitudes y tokens no acreditados quedan como desconocidos. `globalFull:false`.

## Contraste con Gentle Shell 5.3.0

Referencia fija: [notas de la versión y procedencia](https://github.com/Gentleman-Programming/gentle-shell/releases/tag/v5.3.0), commit `60adce7084e6226b548570e258f5ed75db3668f6`. ASEN adopta distribución como paquete versionado de Pi y prueba el recorrido con registro npm local y tarball exacto. No añade postinstalación, sincronizador ni permisos para publicar. La primera publicación queda separada de GitHub Releases y requiere un nombre y una cuenta npm verificados, revisión del contenido público y un candidato aprobado.

- Cancelación: distinguir la petición de parar del cierre observado del ejecutor. Un trabajo conserva su cupo mientras el ejecutor no confirme el fin; un estado histórico no acredita cierre ni ausencia de descendientes.
- Sesiones: se añadieron regresiones del inventario acotado y de rechazo ante corrupción; no se amplió la cota ni se permite saltarse la comprobación consultando por ID. Linux comprobó 69/151/256 registros, no se proclama un resultado nativo en Windows.
- No se migra una preferencia explícita de segundo plano, no se relajan los permisos Auto, no se lanzan servidores desde el verificador y no se importan componentes de Desktop/Tower. El arreglo de `nan/*` no corresponde a un proveedor de ASEN. El chat conserva el formateador de herramientas nativo de Pi.
