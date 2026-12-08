# ASEN — Plan de consolidación de ramas

**Actualizado:** 08/12/2026 · **Base de comparación:** `30836b90f931c679b5c6fc22bc42efd2f2da8691`

## 1. Cifras reales del remoto

| Métrica | Valor |
|---|---|
| Ramas remotas | 276 (sin contar `HEAD`) |
| Solicitudes totales | 178 |
| PR fusionadas | 120 |
| PR cerradas sin fusión | 20 (19 conservan rama; el PR #45 la tiene borrada) |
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

1. Se compara **contenido**, no nombres de rama. Se miran las dos caras antes de decidir: `git diff <base>...<rama> -- <ruta>` muestra lo que cambió la rama desde su ancestro común, y `git diff <candidato> <rama> -- <ruta>` muestra lo que el candidato cambió por su lado. El triple punto omite los cambios del candidato, así que puede hacer creer que se recupera algo ya integrado o esconder un conflicto.
2. Nunca se fusiona una rama que borre archivos del producto sin justificación commit a commit.
3. Una prueba recuperada debe pasar en local antes de entrar.
4. Los duplicados se resuelven por comportamiento cubierto, no por tamaño del diff.
5. Toda recuperación deja rastro en `REGISTRO-AGENTES.md` y en `RESULTADOS-PRUEBAS.md`.

## 4. Ramas preservadas

No se elimina ninguna rama, local ni remota. `development/asen-local` es la única rama de trabajo nueva.

## 5. Estrategia de consolidación definitiva (#115 → #163 → #179 → #192)

**Cadena real verificada (`main` es ancestro de todas):**

```
main
 └─ integration/megatanda-1-3-20261123        (base de #115)
     └─ integration/megatanda-b-consolidada-20261124  (cabeza de #115, base de #163)
         └─ feat/...-consolidacion-20261128           (cabeza de #163, base de #179)
             └─ feat/...-integracion-p04-ctx-rpc-20261203  (cabeza de #179, base de #192)
                 └─ development/asen-local            (cabeza de #192)
```

**Recomendación: consolidar de abajo arriba, no colapsar en un solo PR.**

| Paso | Acción | Por qué |
|---|---|---|
| 1 | Fusionar #115 en su base (`integration/megatanda-1-3`) | 100 commits, revisable por separado |
| 2 | Fusionar #163 en `megatanda-b` | 54 commits; ya incluye M1–M4 |
| 3 | Fusionar #179 en la rama de #163 | 92 commits; P04, CTX-3, CTX-6, RPC |
| 4 | Fusionar #192 en la rama de #179 | 22 commits; correcciones de esta tanda |
| 5 | PR final de `megatanda-1-3` a `main` | Un solo diff contra main, con toda la cadena validada |

**Por qué no retargetear #192 a `main`:** main está en `3052048` (30/10) y la cabeza de #192 está ~3.700 commits por delante. Un PR ahí convierte la revisión en inmanejable y mezcla trabajo ajeno a esta tanda.

**Condición:** cada paso exige CI y Release Gate verdes en su SHA y autorización del propietario. Ninguno se ejecuta automáticamente.

### Verificación de fusión (simulada, sin tocar ramas) · 08/12/2026

Comprobado con `git merge-tree --write-tree` (no modifica árbol ni ramas):

| Eslabón | Conflicto | Diff |
|---|---|---|
| `megatanda-1-3` ← `megatanda-b` (#115) | **No** | 148 archivos · +9663 / −1077 |
| `megatanda-b` ← `consolidacion` (#163) | **No** | 44 archivos · +1899 / −192 |
| `consolidacion` ← `integracion-p04-ctx-rpc` (#179) | **No** | 36 archivos · +3694 / −24 |
| `integracion-p04-ctx-rpc` ← `development/asen-local` (#192) | **No** | 40 archivos · +1817 / −75 |
| `main` ← `megatanda-1-3` | **No** (fast-forward posible: `main` es ancestro) | — |

**Conclusión:** la cadena se puede consolidar en el orden #115 → #163 → #179 → #192 y luego a `main` sin conflictos de texto. Esto **no** autoriza la fusión: falta la aceptación integral y tu autorización.
