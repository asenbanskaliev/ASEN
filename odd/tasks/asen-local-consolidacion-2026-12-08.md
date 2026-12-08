# ASEN — Consolidación y desarrollo local (2026-12-08)

**Objetivo:** recuperar todo el desarrollo de GitHub, consolidar lo mejor y completar los 18 objetivos y 12 puntos en `C:\ASEN-DEVELOPER` sobre Windows.
**Rama:** `development/asen-local` · **Base:** `30836b9` (PR #179) · **Entrega:** commits por unidad de trabajo; publicación sólo con autorización.
**Runner:** `tsx --test` (`npm test`), `tsc --noEmit` (`npm run typecheck`), `npm run check`.

## Specs

- **S1** Repositorio completo con historial y todas las ramas; conservar cambios existentes y no sobrescribir trabajo local.
- **S2** Auditoría real de todas las ramas, PR abiertas/cerradas/fusionadas, historial, pruebas, CodeRabbit, duplicados y documentación. «Actualiza estas cifras». «No des por cerrado ningún objetivo sin evidencia».
- **S3** Elegir la mejor base, verificando que `30836b9` sigue siendo el candidato más avanzado, y crear `development/asen-local` sin tocar las ramas originales ni `main`.
- **S4** Clasificar las 276 ramas y recuperar sólo las mejoras con valor; «No fusiones ramas indiscriminadamente».
- **S5** Preparar Windows: Git, PowerShell, Node y gestor de paquetes, Go si aplica, Pi compatible, compilación, permisos, procesos secundarios, rutas, bloqueos y proveedores. Sin copiar credenciales ni secretos.
- **S6** Cinco equipos paralelos (A arquitectura, B Pi/ejecución, C calidad, D memoria/contexto, E integración/aceptación) con superficies disjuntas y ejecución secuencial cuando compartan archivos.
- **S7** Prioridades: revalidar M1/M2; completar M3/M4; recuperar M5/M6; completar P04 y G02–G07; consolidar CTX-3 y CTX-6; validar objetivos 16, 17 y 18; recuperación tras interrupciones; flujo completo; problemas de Windows; matriz de 30.
- **S8** Pruebas reales locales en Windows (Pi, padre/hijo, recuperación, Writers, sesiones, revisión independiente, memoria, consumo, aislamiento, permisos, limpieza, instalación). Primero sin proveedor; modelos reales sólo con autorización; no simular aceptación.
- **S9** Metodología: TDD, regresión, concurrencia, recuperación, revisión independiente, rendimiento, consumo de tokens, seguridad, integración progresiva. Sin funcionalidades por cantidad.
- **S10** Registro persistente reutilizando los existentes: `ESTADO-DESARROLLO.md`, `PLAN-CONSOLIDACION.md`, `MATRIZ-30-OBJETIVOS.md`, `REGISTRO-AGENTES.md`, `RESULTADOS-PRUEBAS.md`, `PENDIENTES.md`.
- **S11** Reglas: todo en español; no borrar ramas; no tocar `main`; no publicar sin autorización; no ocultar fallos; no inventar resultados; no repetir trabajo; no parar entre tareas autónomas; ante bloqueo, avanzar en otro punto.

## Tasks

- **T1** [S1,S2,S3] Recuperación y base: clon completo, `npm ci`, typecheck, suite, rama local. Evidencia: `RESULTADOS-PRUEBAS.md` R1.
- **T2** [S2,S4] Auditoría de 276 ramas y 178 PR con datos (ancestro, divergencia, estado de PR, ramas destructivas). Evidencia: `PLAN-CONSOLIDACION.md`, `.local-evidence/*.csv`.
- **T3** [S5,S8] Corrección del defecto Windows `EPERM` en el diario de trabajos. Evidencia: `RESULTADOS-PRUEBAS.md` R2, 14/14 ×3.
- **T4** [S10] Registrar estado, plan, matriz, agentes, pruebas y pendientes. Evidencia: los seis documentos de raíz.
- **T5** [S7,S9] Revalidar M1/M2 y auditar objetivos 01–15 contra código y pruebas del SHA actual. Pendiente.
- **T6** [S7] Completar M3/M4: G05/P06 v2, G06 Verifier, G04/P01, M4 anexos, fronteras P04. Pendiente.
- **T7** [S7] CTX-3 y CTX-6 sobre la base actual, con medición. Pendiente.
- **T8** [S7,S8] Pruebas reales locales Windows sin proveedor. Pendiente.
- **T9** [S7] Objetivos 16/17/18: medición, recorrido integral y matriz de compatibilidad. Pendiente.

## Reproducción de la auditoría (T2)

Los CSV de la auditoría no se versionan: `.local-evidence/` está ignorado por Git. Se regeneran así, y con eso T2 deja de depender de archivos locales:

- PR y estado: `gh api "repos/asenbanskaliev/ASEN/pulls?state=all&per_page=100&page=1"` y `...&page=2` → `prs.csv` (`number,state,mergedAt,headRefName,baseRefName,title`).
- Ramas: `git ls-remote --heads origin` más `git merge-base --is-ancestor <rama> 30836b9` → `branch-audit.csv` (`Branch,Sha,Date,Inc,Ahead,Behind,Files,Ins,Del,Subject`).
- Cruce rama↔PR: `branch-pr-join.csv` (`PR,PRState,MergedAt` o `SIN_PR`).
- Patch-id: `git cherry 30836b9 <rama>` → `branch-cherry.csv` (`UniqueCommits,EqCommits`).
- Ramas destructivas: `git ls-tree --name-only <commit>` y `git diff --shortstat 30836b9...<rama>`.

Recuento derivado de esos archivos: 276 ramas; 119 con tip ancestro del candidato y 157 divergentes; 99 sin PR; 178 PR = 120 fusionadas + 20 cerradas sin fusión + 38 abiertas. El remoto tiene hoy 179 PR porque el #192 se abrió después del corte.

## Log

### L1

> «Recuperar todo el desarrollo realizado en GitHub, consolidar las mejores implementaciones y continuar desarrollando ASEN en local hasta completar los 18 objetivos originales y los 12 puntos adicionales. Trabaja de forma autónoma, en megatandas grandes, con máximo esfuerzo y agentes en paralelo cuando no existan conflictos. No te limites a analizar. Implementa, prueba, corrige y valida.»
> «Reglas obligatorias: Todo en español, incluidos comentarios y mensajes de cambios. No eliminar ramas originales. No modificar main directamente. No publicar cambios remotos sin autorización. No ocultar pruebas fallidas. No inventar resultados. No repetir trabajo ya realizado. No detenerse entre tareas que puedan completarse de forma autónoma. Si existe un bloqueo real, trabajar en otros puntos independientes.»

### L2 — 08/12/2026 · Recuperación

Clon completo (`git clone --no-single-branch`), sin historial superficial. `main` en `3052048` (30/10), candidato en `30836b9` y confirmado como punta del PR #179, que a su vez se apoya en #163. Cifras remotas: 276 ramas, 178 PR (120 fusionadas, 19 cerradas, 38 abiertas).

> Nota de recuento (08/12): el total real es 178 PR = 120 fusionadas + **20** cerradas + 38 abiertas. El «19» de este corte salió del cruce por rama (`branch-pr-join.csv`): el PR #45 está cerrado sin fusión y su rama ya no existe, por eso no aparece en ese cruce pero sí en `prs.csv`.

Hallazgo: las ramas `coordination/asen-t16-*-once-*` contienen commits que borran el árbol completo del repositorio. Verificado por `git ls-tree` y `git diff --shortstat`. Se marcan como prohibidas para fusión.

`npm ci` y `npm run typecheck` correctos. Suite: 425 correctas, 1 fallo, 5 omitidas.

### L3 — 08/12/2026 · Corrección del diario

El fallo era real: `renameSync` sobre un destino abierto por otro proceso devuelve `EPERM` en Windows. Se reutiliza el esquema de reintento ya presente en `src/io/atomic-write.ts`, aplicado a la variante síncrona. 14/14 en tres ejecuciones.

### L4 — 08/12/2026 · Registro

Se crean los seis documentos de estado y este documento. `REGISTRO-AGENTES.md` fija las superficies de los equipos A–E. `PENDIENTES.md` ordena los bloques A–G por dependencia.

### L5 — 08/12/2026 · Suite completa tras la corrección

Pendiente de anexar resultado al cerrar la ejecución; se registra en `RESULTADOS-PRUEBAS.md` R16.

## Próximo paso

Revalidar M1/M2 y los objetivos 01–15 contra el código del SHA actual (T5), en paralelo con la segunda ejecución completa de la suite y las auditorías `npm run check`.
