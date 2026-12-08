# ADR-0003 — Clasificación de los riesgos 4 (concurrencia) y 5 (entrega/entorno)

**Estado:** propuesta aceptada como análisis; el cambio de tipo requiere autorización del propietario.
**Fecha:** 08/12/2026 · **Ámbito:** `src/flow/odd-routing.ts`

## Contexto

ASEN declara seis riesgos posibles. `deriveOddFacts` sólo **infiere** los riesgos 1, 2, 3 y 6 a partir de hechos observables. Los riesgos 4 (concurrencia sobre estado compartido) y 5 (entrega/entorno) sólo existen si el modelo los declara explícitamente.

Se pidió estudiar una clasificación objetiva que no produzca falsos positivos ni bloquee la ejecución paralela.

## Hechos relevantes

- `OddRiskOperation` sólo admite `destructive_git`, `external_write`, `credential_or_auth` y `security_boundary`.
- Cualquier `riskOperations` no vacío ya fuerza `risk="high"` y, por tanto, `verification="independent"`.
- `needsIndependent` exige además `writes.length > 0 && namedRisks.length > 0`.
- **`canMaterializeOddPartition` exige `namedRisks.length === 0`**: añadir un riesgo nombrado **desactiva** la partición en unidades paralelas.

## Opciones evaluadas

| Opción | Efecto | Veredicto |
|---|---|---|
| Inferir 4 desde `taskUnits.length >= 2` | Casi todo plan particionado pasa a riesgo nombrado → pierde la partición y exige Verifier | **Rechazada**: falso positivo casi universal |
| Inferir 5 desde `changeKind === "configuration"` | Escala cualquier cambio de configuración, incluso de aplicación | **Rechazada**: falso positivo amplio |
| Inferir 5 desde `external_write`/`destructive_git` | Cero falsos positivos, pero **desactiva la partición** por la regla anterior | **Viable con coste**, requiere decisión |
| Añadir `OddRiskOperation: "concurrent_shared_state"` e inferir 4 desde ahí | Objetivo y declarativo; no adivina por estructura del plan | **Recomendada**, requiere cambio de tipo/schema |

## Decisión

1. **No** se añaden heurísticas deducidas de `taskUnits` ni de `changeKind`.
2. El riesgo 5 puede inferirse de `external_write`/`destructive_git`, pero **sólo si el propietario acepta** que esos planes pierdan la partición paralela.
3. La vía limpia para el riesgo 4 es una operación explícita nueva (`concurrent_shared_state`), que el modelo declara cuando hay estado externo compartido.

## Consecuencias

- Hoy un plan puede ejecutarse en paralelo sin haber declarado riesgo de concurrencia. La mitigación existente es el lease por workspace (`workspace-writer-lease`) y la disjunción de superficies (`parallel-worktrees`), que impiden dos escritores sobre el mismo árbol, pero **no** dos procesos hablando con la misma base de datos o servicio.
- Ninguna de estas decisiones cambia `globalFull` ni la aceptación: son política de enrutamiento y verificación.

## Estado de implementación

**Implementado el 08/12/2026 con autorización explícita del propietario**
(«utilizar clasificación explícita, evitando heurísticas poco fiables»):

- `OddRiskOperation` admite `concurrent_shared_state`; el riesgo 4 se infiere sólo de esa operación.
- El riesgo 5 se infiere de `external_write` y `destructive_git`.
- Dos unidades independientes **no** infieren concurrencia.
- Consecuencia aceptada: un plan con riesgo nombrado deja de particionarse (`canMaterializeOddPartition` exige `namedRisks` vacío) y exige Verifier independiente.

Evidencia: `tests/odd-routing.test.ts` («los riesgos 4 y 5 solo se infieren desde operaciones explicitas»).
