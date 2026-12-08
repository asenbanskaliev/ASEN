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
