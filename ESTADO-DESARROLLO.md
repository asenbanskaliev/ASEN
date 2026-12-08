# ASEN — Estado del desarrollo local

**Actualizado:** 08/12/2026 · **Responsable:** desarrollo autónomo local · **Carpeta:** `C:\ASEN-DEVELOPER`
**Estado global:** `globalFull:false` (ninguna fila se eleva sin evidencia real sobre el mismo SHA).

## 1. Base de trabajo

| Elemento | Valor |
|---|---|
| Repositorio | https://github.com/asenbanskaliev/ASEN |
| Clon | completo, `--no-single-branch`, sin historial superficial |
| Rama local | `development/asen-local` |
| Rama remota | publicada en `origin/development/asen-local` (autorización del propietario, 08/12/2026); cabecera remota verificada contra la local tras el push |
| Commit base | `30836b90f931c679b5c6fc22bc42efd2f2da8691` (03/12/2026) |
| Origen del base | PR #179 «Candidato E: consolidar P04, CTX-3, RPC y CTX-6 sobre #163», punta de `feat/asen-equipo-E-E1-g2-integracion-p04-ctx-rpc-20261203` |
| Base del PR #179 | `feat/asen-equipo-E-M3-M4-g2-consolidacion-20261128` (PR #163) |
| Estado del PR #179 | abierto, no borrador, `MERGEABLE`, CI completa en verde, CodeRabbit `COMMENTED` |

`main` **no** se usa como fuente de desarrollo y permanece intacto. Su punta es del 30/10/2026 y está contenida en la historia del candidato.

## 2. Por qué este base

- Es la única rama que ya consolida #163 (M3/M4), #169 (cierre P04), #176 (CTX-3), #177 (RPC) y #178 (CTX-6).
- Sus comprobaciones CI del SHA exacto están todas en verde (incluye Windows, Linux y macOS, cuatro shards de pruebas en Windows, matriz de soporte Pi y empaquetado).
- Las ramas posteriores (04/12) son sólo pruebas y documentación de O16/T17 encima de este SHA, no código de producto más avanzado.
- Las ramas `coordination/asen-t16-*-once-*` y `coordination/asen-megatandas-20261125` **no** son bases válidas: sus commits eliminan el árbol completo del repositorio (≈233.900 líneas) y dejan sólo archivos de evidencia en la raíz. Nunca deben fusionarse.

## 3. Entorno local (Windows)

| Herramienta | Versión | Estado |
|---|---|---|
| Windows | win32 | soportado por CI |
| Git | 2.54.0.windows.1 | OK |
| GitHub CLI | 2.96.0, cuenta `asenbanskaliev` | autenticado (scopes `repo`, `workflow`, `gist`, `read:org`) |
| Node.js | 26.13.1 | cumple `engines: >=22` |
| npm | 12.2.1 | OK |
| Go | 1.26.2 | presente (el proyecto no lo requiere) |
| Pi (`pi`) | 1.7.0 global | el proyecto fija `@earendil-works/pi-coding-agent@^1.6.0` (peer `>=1.2.0`) |
| Paquete Pi instalado | 1.6.0 | instalado desde el lock |
| pnpm / bun | ausentes | no requeridos por el repositorio |
| `node-pty` | scripts de instalación bloqueados por `allowScripts` | **riesgo abierto**: las rutas PTY/ConPTY pueden no cargar en local |

## 4. Estado verificado hoy

- `npm ci` correcto (129 paquetes).
- `npm run typecheck` correcto (`tsc --noEmit`, 0 errores).
- `npm run build` correcto; `node dist/cli.js --version` devuelve `0.1.0`.
- `node dist/cli.js doctor` en home aislado: exit 0, `collection.status=complete`, `managed.inspection.status=absent`, `runtimeReady:false` (correcto: no hay instalación gestionada).
- Ocho auditorías del repositorio en verde: ciclos de importación, paridad de fase 10, skills, paridad de contratos de skill, paridad de memoria, ecosistema, frontera upstream y plan EF.
- Suite completa: **425 correctas, 1 fallo, 5 omitidas** en el primer corte. Esa cifra corresponde al conjunto ejecutado antes de que el runner se detuviera por el fallo; el total de pruebas del repositorio es mayor.
- Segundo corte: el runner abortó el chunk `remaining-6` por su límite interno de 600 s (no por un test). Se repite con presupuesto ampliado por variables de entorno del propio runner, sin modificar tests ni runner.
- El fallo era real, no ambiental: `background-job-journal` usaba `renameSync` sobre un destino que otro proceso puede tener abierto; en Windows eso devuelve `EPERM`. Corregido reutilizando el esquema de reintento acotado ya vigente en `src/io/atomic-write.ts`. Archivo afectado: `src/runtime/agents/background-job-journal.ts`.
- Tras la corrección, `tests/background-job-journal.test.ts` da 14/14 en tres ejecuciones consecutivas.
- `node-pty` y `esbuild` cargan correctamente pese al aviso de `allowScripts` del instalador.
- `tests/rdd-reproduction.test.ts` usaba `--experimental-transform-types`, eliminado en Node 26; corregido a `--import tsx` → **24/24**.
- Nueva prueba de integración del Verifier en el dispatcher real: **4/4** (sin Verifier no hay consentimiento, ni agente, ni cambio de diario).
- Sustitución de checkpoint de revisión: defecto reproducido en RED y cerrado en GREEN (**11/11** con las pruebas de checkpoint). Los bytes ya se leen de un descriptor con identidad verificada.
- `tests/skill-lifecycle.test.ts` usaba la misma opción eliminada de Node; corregido → **12/12**. No quedan más apariciones.
- **Suite completa en verde sobre `46c40a8`**: exit 0, 17 bloques, 5183 pruebas, 5108 correctas, 0 fallos, 75 omitidas declaradas (`RESULTADOS-PRUEBAS.md` R16). Las revisiones posteriores (`bf6e858`, `e522484`) no tienen pasada completa propia: su validación es `tsc --noEmit` más las suites de los archivos tocados.
- **Paquete instalable verificado**: `verify:pack` → `PACK_ENV_BOUNDARY_PASS`, 712 archivos, 11 comandos RPC y 17 herramientas visibles en host Pi real, 0 invocaciones de modelo (R17).

## 5. Cambios locales (commits en `development/asen-local`)

| Commit | Contenido |
|---|---|
| `807714c` | reintento de reemplazo atómico ante `EPERM` en el diario de trabajos + registro inicial |
| `102899e` | el mismo reintento aplicado a `claimInterruptedForRetry` + prueba con denegación inyectada |
| `bb7a355` | presupuesto de detección de 120 s en las pruebas de marcadores de conflicto |
| `b558c02` | aislamiento de tres pruebas pesadas en el planificador de pruebas de Windows + anexos de auditoría |
| `1f99a70` | bloqueo del Verifier probado en el dispatcher real + compatibilidad de `rdd-reproduction` con Node 26 |
| `cce8808` | checkpoint de revisión ligado a la identidad del descriptor (B5) + `skill-lifecycle` compatible con Node 26 |

## 6. Documentos de este registro

- `PLAN-CONSOLIDACION.md` — clasificación de las 276 ramas y reglas de recuperación.
- `MATRIZ-30-OBJETIVOS.md` — 18 objetivos + 12 puntos, con evidencia y faltantes.
- `REGISTRO-AGENTES.md` — equipos A–E, superficies y coordinación.
- `RESULTADOS-PRUEBAS.md` — evidencia reproducible por comando.
- `PENDIENTES.md` — cola ordenada de trabajo.

## 7. Reglas vigentes

- Todo el artefacto técnico en español; sin atribución de IA en commits; conventional commits.
- No se toca `main`; no se publican cambios remotos sin autorización explícita.
- No se declara un objetivo cerrado sin evidencia actual sobre el SHA indicado.
- Las pruebas fallidas, omitidas o no ejecutadas se informan tal cual.
- Primero pruebas sin proveedor; los modelos reales sólo con autorización y con control de consumo.
