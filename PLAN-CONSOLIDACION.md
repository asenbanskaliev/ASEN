# ASEN — Plan de consolidación de ramas

**Actualizado:** 08/12/2026 · **Base de comparación:** `30836b90f931c679b5c6fc22bc42efd2f2da8691`

## 1. Cifras reales del remoto

| Métrica | Valor |
|---|---|
| Ramas remotas | 276 (sin contar `HEAD`) |
| Solicitudes totales | 178 |
| PR fusionadas | 120 |
| PR cerradas sin fusión | 19 |
| PR abiertas | 38 |
| Ramas cuyo tip es ancestro del candidato | 119 |
| Ramas divergentes del candidato | 157 |
| Ramas sin PR asociada | 99 |

`git cherry` marca casi todo como «commit único» porque los PR se fusionaron con *squash* (el patch-id cambia). Por eso la clasificación se hace por **estado del PR**, no por patch-id.

## 2. Clasificación

### 2.1 Ya incorporado (120 ramas con PR fusionada)

Contenido en la historia de `main`. No se re-fusionan. Si alguna aporta una prueba o documento útil, se recupera el archivo puntual, nunca la rama.

### 2.2 Trabajo abierto real (38 PR abiertas)

Todas parten del candidato o de su cadena. Se recuperan **sólo** las que aporten código de producto contrastado, una prueba con valor de regresión o una corrección necesaria. Ninguna se fusiona en bloque.

Las que no son evidencia sino producto:

| PR | Rama | Qué aporta | Decisión propuesta |
|---:|---|---|---|
| 179 | `feat/...-integracion-p04-ctx-rpc-20261203` | **base elegida** | adoptada como `development/asen-local` |
| 163 | `feat/...-consolidacion-20261128` | M3/M4 consolidados | ancestro de la base |
| 169 | `feat/...-p04-cierre-consolidado-20261130` | cierre P04 | ancestro de la base |
| 176 | `feat/...-ctx3-memoria-20261201` | CTX-3 | ancestro de la base |
| 177 | `feat/...-rpc-estabilidad-20261202` | estabilidad RPC | ancestro de la base |
| 178 | `feat/...-ctx6-reversion-20261202` | CTX-6 | ancestro de la base |
| 156 | `integration/asen-megatandas-3-4-20261126` | M3/M4 previo | comparar residuales contra #163 antes de descartar |
| 153 | `feat/...-recuperacion-diario-152` | recuperación del diario | comparar con la corrección local del diario |
| 115 | `integration/megatanda-b-consolidada-20261124` | megatanda B | ancestro de la cadena; no re-fusionar |
| 61 | `feat/flujo-de-agentes-20261115` | plan rector, 42k líneas | referencia documental; no fusionar |
| 189–191 | `docs/...o18`, `proof/...o16` | evidencia O18/O16 | recuperar como evidencia, no como código |

El resto de las PR abiertas (131–188) son incrementos pequeños o andamiaje de pruebas T16/T17 (`+` sólo, sin borrados): se tratan como **evidencia experimental**, no como producto.

### 2.3 Ramas sin PR (99)

| Grupo | Ejemplos | Decisión |
|---|---|---|
| Evidencia T16/T17 aditiva sobre el candidato | `test/asen-t16-*`, `proof/asen-t17-*`, `feat/...-t17-*` | **No fusionar.** Son suites y artefactos de observación; se citan como evidencia y se pueden reutilizar archivos sueltos si una prueba concreta hace falta |
| **Destructivas** | `coordination/asen-t16-*-once-*` (12 ramas) | **Prohibido fusionar.** Sus commits borran el árbol completo (≈233.900 líneas) y dejan 5 archivos de evidencia en la raíz |
| Árbol antiguo de coordinación | `coordination/asen-megatandas-20261125` | Sólo lectura documental (515 commits adelante, 377 atrás, 225.440 borrados respecto del candidato) |
| Era septiembre–octubre | `feat/v1-core`, `phase-11..16`, `audit/*`, `release/v1-hardening` | Superadas por la línea actual; no aportan código vivo |
| Experimentos | `experiment/a4r-validation`, `copilot/*`, `test/ci-pre1-nvidia-real` | Cerradas o sin continuidad; no recuperar |

## 3. Reglas de recuperación

1. Se compara **contenido**, no nombres de rama: `git diff <base>...<rama> -- <ruta>` antes de decidir.
2. Nunca se fusiona una rama que borre archivos del producto sin justificación commit a commit.
3. Una prueba recuperada debe pasar en local antes de entrar.
4. Los duplicados se resuelven por comportamiento cubierto, no por tamaño del diff.
5. Toda recuperación deja rastro en `REGISTRO-AGENTES.md` y en `RESULTADOS-PRUEBAS.md`.

## 4. Ramas preservadas

No se elimina ninguna rama, local ni remota. `development/asen-local` es la única rama de trabajo nueva.
