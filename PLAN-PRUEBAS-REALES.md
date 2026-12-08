# ASEN — Plan de pruebas reales (agrupadas para minimizar consumo)

**Base:** `bf6e858` · **Objetivo:** cerrar las filas que exigen modelo real sin repetir ensayos costosos.
**Regla:** cada grupo se ejecuta una vez sobre un SHA exacto; sus recibos valen para todas las filas que cubre. Nada se repite «por si acaso».

## Grupos

| Grupo | Sesiones | Qué se ejecuta | Filas que cubre | Consumo orientativo |
|---|---:|---|---|---|
| **R1 — Decisión natural** | 1 Pi principal | Petición simple, ambigua y de riesgo alto; una aclaración; cambio de perfil en caliente | 01, 02, 03, 14, Ad.01, Ad.02 | 3–5 turnos, modelo barato |
| **R2 — Dos Writers** | 2 Pi Writers + 1 padre | Dos unidades independientes en worktrees distintos, un dependiente, ampliación de ámbito rechazada, entrega única y recuperación tras corte | 05, 06, 07, 08, Ad.04, Ad.06, Ad.07, Ad.08, Ad.09 | 2 procesos × 1 escritura exacta |
| **R3 — Revisión doble** | 2 jueces + 1 Fix | Dos jueces sobre el candidato conjunto, hallazgo, corrección acotada y re-revisión | 11, 12, 13, Ad.10 | 4 revisiones (2 antes / 2 después) |
| **R4 — Fallback** | 1 Pi | Error 429 y credencial inválida; modelo efectivo y alternativa observada | 09, 10 | 2 intentos, sin reintentos |
| **R5 — Medición A/B** | series sintéticas + 1 real | Tres tareas × tres repeticiones, coste real o `unknown` | 16, 17, Ad.11 | el más caro: presupuestar antes |
| **R6 — Matriz Pi con modelos** | 3 sistemas × 4 modos | Sólo las celdas que requieren modelo; el resto ya está en CI | 18, Ad.12 | 12 celdas, modelo mínimo |

## Qué NO hay que repetir

- CI completa, Release Gate y matriz sin modelos: ya verdes en `bf6e858`.
- `verify:pack` (instalación, 11 comandos RPC, 17 herramientas, 0 modelos): ya ejecutado.
- Pruebas de concurrencia, symlink, sustitución y `GIT_DIR`: cubiertas offline.
- E2A/E3 históricos de noviembre: válidos sólo como referencia; **no** acreditan este SHA.

## Orden recomendado

1. **R4** (barato, valida la política de fallback antes de gastar en lo demás).
2. **R1** (una sola sesión, cubre 5 filas).
3. **R2** (el de mayor valor: dos escritores reales).
4. **R3** (revisión doble sobre el candidato de R2, mismo SHA).
5. **R5** sólo con presupuesto aprobado.
6. **R6** al final, porque depende de tener el SHA congelado.

## Precondiciones que no puedo aportar

- Credenciales autorizadas por el propietario para cada proveedor.
- Presupuesto declarado para R5 y R6.
- Autorización explícita de consumo (el repo exige consentimiento separado por ensayo).

## Criterio de cierre por fila

Una fila se eleva sólo si el recibo del grupo declara `PASS` sobre el **SHA actual**, con el paso de inferencia realmente ejecutado. Un recibo de otro SHA no vale.
