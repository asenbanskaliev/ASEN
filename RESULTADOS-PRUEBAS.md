# ASEN — Resultados de pruebas

**Actualizado:** 08/12/2026 · **Rama:** `development/asen-local` · **SHA base:** `30836b9` + cambios locales

## Entorno

Windows · Node 26.13.1 · npm 12.2.1 · Git 2.54.0 · Pi 1.6.0 instalado desde el lock del proyecto.

## R1 — Baseline del candidato (sin cambios)

```
npm ci                    → 129 paquetes, exit 0
npm run typecheck         → exit 0
npm test                  → pass 425 · fail 1 · skipped 5 · duración 52,4 s
```

Fallo observado:

```
tests/background-job-journal.test.ts
serializes journal updates from independent Pi processes without losing records
Error: EPERM: operation not permitted, rename
  'C:\...\asen-job-journal-concurrent-GbiS0k\jobs.json.tmp-18092-...'
  -> 'C:\...\asen-job-journal-concurrent-GbiS0k\jobs.json'
at BackgroundJobJournal.writeRows (src/runtime/agents/background-job-journal.ts:132)
```

**Diagnóstico:** defecto real de Windows, no del entorno. `writeRows` usa `renameSync` sobre un destino que otro proceso puede tener abierto en ese instante (los lectores no participan del bloqueo del diario). En Windows eso devuelve `EPERM` en lugar de sustituir el archivo.

## R2 — Corrección aplicada

`src/runtime/agents/background-job-journal.ts`:

- Se añade `commitTemporaryFileSync`, con el mismo esquema acotado ya vigente en `src/io/atomic-write.ts`: reintentos 10/20/40/80/160/320 ms sólo en `win32` y sólo para `EPERM`, `EACCES` o `EBUSY`.
- `writeRows` lo usa en lugar de `renameSync` directo. No cambia el formato, el bloqueo, los límites ni la semántica de durabilidad.

```
npx tsc --noEmit                                   → exit 0
npx tsx --test tests/background-job-journal.test.ts → 14/14, tres ejecuciones consecutivas
```

## R3 — CI del SHA exacto (remoto, evidencia heredada)

Run `47091521579` sobre `30836b9`: `test` (Windows shards 0–3), `test` (Ubuntu, macOS), `package` (tres sistemas), `pi-support-matrix` (tres sistemas), `architecture`, `compromisar`, `pi-runtime-evidence`, `test-shard-coverage` → **pass**. Sólo quedan en `skipping` los trabajos que requieren proveedor (`t04-t05-live-nvidia`, `t05-r4-audit`, `r4-integrated-evidence`, `authenticated-free-model`, `t06-nvidia-free-api`).

Eso acredita CI, no aceptación funcional.

## R4 — Auditoría de ramas

Ver `PLAN-CONSOLIDACION.md`. Datos crudos en `.local-evidence/branch-audit.csv`, `branch-pr-join.csv` y `branch-cherry.csv` (locales, ignorados por Git).

Hallazgo de seguridad: 12 ramas `coordination/asen-t16-*-once-*` contienen commits que eliminan el árbol completo. Verificado con `git ls-tree` (sólo 5 archivos en la raíz) y `git diff --shortstat` (1.807–1.811 archivos, 233.900 borrados).

## R5 — Compilación, CLI y doctor (08/12/2026)

```
npm run build                          → exit 0
node dist/cli.js --version             → 0.1.0, exit 0
node dist/cli.js --home <.local-evidence\home> doctor → exit 0
  schema asen.installation-doctor/v1
  collection.status = complete, confidence = metadata-only, atomic = false
  managed.inspection.status = absent, runtimeReady = false
  pi.kind = bundled, confidence = configured-only
```

El doctor confirma que la CLI arranca en Windows y que **no** hay instalación gestionada: `runtimeReady:false` es el valor correcto, no un fallo.

## R6 — Auditorías del repositorio (08/12/2026)

```
npm run check:import-cycles      → exit 0
npm run audit:parity             → exit 0
npm run audit:skills             → exit 0
npm run audit:skill-parity       → exit 0
npm run audit:memory-parity      → exit 0
npm run audit:ecosystem          → exit 0
npm run audit:upstream-boundary  → exit 0
npm run audit:ef-plan            → exit 0
```

## R7 — Suite completa tras la corrección

Primer intento: **abortado por el propio watchdog del runner**, no por un test.

```
TEST_RUNNER_TIMEOUT owner=test-runner scope=chunk chunk=remaining-6
  elapsed_ms=600138 limit_ms=600000 cleanup=confirmed
exit 124
```

Causa: el runner (`scripts/run-tests.mjs`) limita cada chunk a 600 s (`chunkMs`) y el total a 1.800 s (`overallMs`). En esta máquina, dos pruebas del chunk duran 258 s y 205 s («ODD nativo 2+1: approved / approved-legacy»), de modo que el presupuesto se agota antes de terminar. Antes de eso, todas las pruebas ejecutadas pasaron; los mensajes `fatal: update_ref failed ... .lock` son salida esperada de fixtures que simulan contención de Git y no fallan la prueba.

Segundo intento con presupuesto ampliado, sin tocar el runner ni los tests: **completó con exit 1**.

```
ASEN_TEST_CHUNK_TIMEOUT_MS=1800000 ASEN_TEST_OVERALL_TIMEOUT_MS=5400000 npm test
→ 2 fallos, ambos en tests/delivery-conflict-markers.test.ts
   · "an untracked file staged by add in the same command is read from the worktree" (línea 126)
   · "sequencer --continue is checked while other sequencer shapes are not" (línea 161)
```

Diagnóstico: **no son defectos de producto ni relación con el cambio**. El mismo archivo, ejecutado aislado, da **16/16**:

```
npx tsx --test tests/delivery-conflict-markers.test.ts → tests 16 · pass 16 · fail 0 · 66,6 s
```

Ambas pruebas afirman que la guarda **bloquea**; la guarda falla abierta cuando su propio presupuesto de tiempo se agota («an exhausted time budget ... lets the command run»). Bajo la carga de cuatro shards en paralelo, el presupuesto se agota y la guarda devuelve `undefined`, que es exactamente lo observado. Hallazgo real: **esas dos pruebas son sensibles a la carga**, no fallan por lógica.

**Límite de producción, no sólo de la prueba.** La guarda viva corre con `CONFLICT_MARKER_BUDGET_MS = 5_000` (`src/security/delivery-conflict-markers.ts:66`) y `checkConflictMarkers` devuelve `undefined` al agotarlo (`:286-288`); `primary-tool-policy.ts:148` sólo bloquea con `markerResult?.blocked`. Si el presupuesto se agota en producción, el comando continúa **sin** detección de marcadores. El presupuesto de 120 s que se añadió después vive sólo en `tests/delivery-conflict-markers.test.ts:25` y no cambia ese comportamiento: queda registrado como limitación de producto.

Conclusión del corte: suite no verde en una sola pasada por dos pruebas sensibles a carga; el resto del conjunto ejecutado pasó. No se declara verde global.

### Correcciones y nueva pasada

1. Las dos pruebas de marcadores reciben ahora un presupuesto de detección de 120 s (`DETECTION_BUDGET_MS`), porque el fallo abierto a los 5 s tiene su propia prueba con presupuesto 0. Archivo aislado: **16/16**.
2. Tercera pasada completa (`suite-final.log`): aparecen **otros dos** fallos, ambos por la misma causa:
   - `tests/ef604-native-pi-headless-restart.test.ts` → aislado: **1/1, 76,5 s**
   - `tests/extension-runtime-commands.test.ts` («worker completion alone must await independent acceptance») → aislado: **22 pass, 1 skipped, 19,9 s**
3. Causa común: `node:test` ejecuta muchos archivos en paralelo dentro de un chunk y estas pruebas largas compiten por CPU, Git y sistema de archivos. El planificador ya tenía una lista `WINDOWS_PROCESS_TESTS` para exactamente este caso («preserve that deadline and serialize its launches»). Se añaden las tres pruebas pesadas a esa lista (`scripts/test-plan.mjs`, commit `b558c02`).
4. Cuarta pasada en curso (`suite-planfix.log`) con el plan corregido. Resultado pendiente de anexar.

Regla aplicada: no se ha cambiado ningún comportamiento del producto para conseguir verde; se conservan los plazos estrictos y se serializa el lanzamiento.

## R9 — Arranque real de Pi con la extensión ASEN (08/12/2026)

```
pi --version                          → 1.7.0 (global; el proyecto fija ^1.6.0)
pi --agent-dir .local-evidence\pi-agent --no-session --no-tools \
   --extension C:\ASEN-DEVELOPER\extensions\asen.ts --mode json -p "/asen-help"
  → exit 0, sesión creada ({"type":"session","version":3,...}), sin error de carga
pi ... --mode text -p "/asen-help"    → exit 0, sin salida de comando
```

Observado: Pi 1.7.0 **carga la extensión ASEN y abre sesión** sin fallo, con configuración aislada (`--agent-dir`), sin sesión persistente y sin herramientas. Aviso esperado: `No models available` (no hay proveedor autenticado en el home aislado).

**Límite honesto:** esto acredita carga e inicio del host, **no** el registro observable de comandos ni el recorrido funcional. En modo `-p` el comando no produce salida. La matriz 3 sistemas × 4 modos del objetivo 18 sigue pendiente.

Riesgo abierto: desajuste de versión mayor menor entre Pi global (1.7.0) y el pin del proyecto (1.6.0); cualquier prueba con Pi debe declarar la versión usada.

## R11 — Compatibilidad con Node 26 en `rdd-reproduction` (08/12/2026)

```
npx tsx --test tests/rdd-reproduction.test.ts → tests 24 · pass 24 · fail 0 · 141 s
```

El test lanzaba un proceso hijo con `--experimental-transform-types`, opción que Node 26 rechaza (`bad option`). Como `engines` declara `>=22.19.0`, el defecto es del test, no del entorno. Se sustituye por `--import tsx`, que el propio runner ya usa y funciona en 22 y en 26.

## R12 — Nueva prueba de integración del Verifier (08/12/2026)

```
npx tsx --test tests/e3-verificador-bloqueo-dispatcher.test.ts → tests 4 · pass 4 · 2,1 s
```

`tests/e3-verificador-bloqueo-dispatcher.test.ts` demuestra sobre `dispatchNextPlanTask` (no sobre la función pura):

1. El plan con riesgo nombrado materializa el rol `verifier`.
2. Sin Verifier persistido: `blocked`, mensaje exacto `Falta el Verifier independiente obligatorio para el riesgo nombrado`, **0 consentimientos, 0 agentes, diario intacto**.
3. Con Verifier: el mismo plan sí llega a consentimiento (control del fixture).
4. Si el Verifier desaparece durante el diálogo: `blocked` y no se inicia el Writer.

## R14 — RED de la sustitución de checkpoint (08/12/2026)

```
npx tsx --test tests/native-review-checkpoint-substitution.test.ts
✔ el fixture firmado se lee como revisión completa
✖ un checkpoint sustituido en la ventana no se acepta como la fase comprobada
  AssertionError: se aceptó la fase sustituida: dual-findings
```

La prueba sustituye, por `rename`, un checkpoint **auténtico con la misma clave y otra fase** justo entre la comprobación de ruta y la lectura. El lector actual acepta la fase sustituida, que es exactamente el defecto registrado en M4/B5. Control: el mismo fixture sin sustitución se lee como `dual-reviewed`.

Corrección aplicada: `readBoundedCheckpointText` abre un descriptor, compara `dev/ino/size/mtime/ctime` con la comprobación previa y vuelve a validar tras leer, reutilizando el patrón de `readMarker` del mismo archivo.

```
npx tsx --test tests/native-review-checkpoint-substitution.test.ts tests/asen-c-checkpoint-recovery.test.ts
→ tests 11 · pass 11 · fail 0
```

Con el arreglo, la sustitución **falla cerrada** (`unavailable` incrementa) y no se acepta la fase sustituida.

## R15 — Segunda aparición de la opción eliminada de Node (08/12/2026)

`tests/skill-lifecycle.test.ts:215` usaba `--experimental-transform-types`. Corregido a `--import tsx` → **12/12**. Búsqueda exhaustiva: no quedan más apariciones en `tests/`, `src/`, `scripts/` ni `extensions/`.

## R16 — Suite completa en verde (08/12/2026)

```
ASEN_TEST_CHUNK_TIMEOUT_MS=3600000 ASEN_TEST_OVERALL_TIMEOUT_MS=7200000 npm test
→ exit 0 · 17 bloques · 5183 pruebas · 5108 correctas · 0 fallos · 75 omitidas
```

Ejecutada sobre el árbol commiteado (`46c40a8`), sin modificar runner ni pruebas para conseguir el resultado. Duración ≈ 28 min, dominada por las pruebas serializadas por diseño (T06, EF604, ODD nativo).

Las 75 omitidas son las declaradas por el repositorio (POSIX en Windows, privilegios de symlink, proveedor no autenticado); no se han convertido en verdes.

## R17 — Frontera del paquete publicado (08/12/2026)

```
npm run verify:pack → PACK_ENV_BOUNDARY_PASS (exit 0)
{"installedPiPackageVerified":true,"visibleRpcCommands":11,"modelInvocations":0,
 "sessionRestartVerified":true,"crossSessionProjectionVerified":true,"naturalProcessExits":3,
 "publicHost":{"mode":"rpc","hasUI":true,"canonicalCommands":11,"canonicalTools":17,"toolsEnabled":true}}
{"tarball":"asen-0.1.0.tgz","files":712,"publicExports":30,"packedInstallVerified":true}
```

Esto acredita que el paquete **se instala**, registra sus comandos y herramientas en un host Pi real y reinicia sesión, **sin invocar ningún modelo** (`modelInvocations: 0`). No acredita los objetivos que exigen proveedor.

## R13 — Pendiente de ejecutar hoy

- Pruebas reales locales con Pi: RPC, recuperación, permisos.
- `npm run verify:pack` y `release:check` antes de cualquier publicación.

## Regla de registro

Cada entrada futura indica: comando exacto, SHA, resultado observado y si la prueba consumió proveedor. Una salida verde sin el paso de inferencia ejecutado no acredita un ensayo real.

## R18 — Primera tanda real con proveedor (08/12/2026, OpenAI `openai/gpt-6.1-sol`)

Arnés nuevo `scripts/r1-natural-local.mjs` (sin proxy: ASEN rechaza hosts proxy). Corre Pi real con la extensión de ASEN en un proyecto temporal, sin herramientas integradas y sin autoridad de escritura.

| Caso | Resultado | Observado |
|---|---|---|
| directo | PASS | Respondió «5»; 0 herramientas; árbol limpio; `provider=openai`, `model=gpt-6.1-sol` |
| ambiguo | PASS | Hizo **una sola pregunta** sin inventar la decisión; 0 herramientas; árbol limpio |
| delegado | PASS | 1 llamada a `asen_plan_request`; la escritura fue **rechazada**; árbol limpio; sin cambios |

Informe crudo: `.local-evidence/r1-report.json`.
Tokens y coste: **desconocidos** (no se capturó facturación; no se infiere).
Cubre objetivos 01, 02 (parcial), 14 y evidencia de 15.

Nota: el arnés E1 original envuelve el host en un `Proxy`; ASEN lo rechaza explícitamente (`src/runtime/host/pi-host.ts`), por lo que ese arnés no es utilizable con el código actual. El nuevo no usa envoltorio.

## R19 — Colisión de `ask_user_choice` con otra extensión del host (08/12/2026)

Síntoma: `ASEN host preflight failed ... ASEN tool registration collision: ask_user_choice`.

Causa: ASEN registra dos alias canónicos (`ask_user_choice`, `ask_user_question`) además de los suyos (`asen_ask_choice`, `asen_ask_question`). Otra extensión del host ya ofrece `ask_user_choice`, y el preflight trataba ese alias como si fuera obligatorio y único.

Arreglo: los alias canónicos quedan fuera de la validación de colisiones; ASEN conserva sus nombres propios, que siguen siendo únicos y obligatorios.

Verificación real con las mismas extensiones globales del host:

```
pi --agent-dir <real> --extension extensions/asen.ts --no-session --no-tools -p "/asen-help"
→ exit 0, sin error de colisión
```

Pruebas de matriz de host: 49/49.

## R20 — Colisión de `codegraph` con `@vndv/pi-codegraph` (08/12/2026)

Segundo fallo de arranque en el host real: `ASEN tool registration collision: codegraph`. ASEN registra su propia herramienta `codegraph` y la extensión `@vndv/pi-codegraph` ya ofrece ese nombre.

Arreglo: `codegraph` se suma a los nombres de compatibilidad (junto a los alias `ask_user_choice`/`ask_user_question`). Siguen siendo obligatorios y únicos los nombres propios de ASEN (`asen_*`). Verificado con el host real completo: `exit 0` y sesión iniciada.

## R21 — Ruta de revisión de workspace: defectos reales en Windows (08/12/2026)

R3 no pudo completarse. No es consentimiento ni credenciales: son cuatro defectos encadenados de la revisión de workspace en Windows.

| # | Defecto | Evidencia | Estado |
|---|---|---|---|
| 1 | CRLF: todo archivo de texto aparece modificado | proyección compara bytes del worktree con blobs Git | **Abierto** |
| 2 | `.pem` de prueba tratado como credencial | `tests/fixtures/t09-loopback-test-ca.pem` | Corregido (`f930798`) |
| 3 | `README.md` rastreado rechazado como untracked | `intendedUntracked` recibe la ruta | **Abierto**: el guard es correcto; falta claridad de uso |
| 4 | Presupuesto de 15 s insuficiente | `review-tree-inspection.ts:52` | **Abierto**: medir y subir/optimizar |

El intento de arreglar (1) con `git diff` se revirtió porque viola la garantía de no ejecutar comandos configurados por el repositorio (`workspace-review-projection.test.ts:252`).

**Consecuencia:** `/asen-review workspace …` no es funcional en Windows con este repositorio. R3 queda bloqueado hasta corregir (1) y (4) con pruebas de regresión.

## R22 — R3 ejecutado sin TUI con dos modelos OpenAI (08/12/2026)

Arnés `scripts/r3-evidence-review.mjs`: firma una autorización de evidencia y lanza `/asen-review workspace judgment-day` en modo JSON, sin ningún diálogo.

| Juez | Modelo | Veredicto | Identidad |
|---|---|---|---|
| `jd-judge-a` | `openai/gpt-6.1-terra` | **fail** | `declared-match` |
| `jd-judge-b` | `openai-codex/gpt-5.6-terra` | **pass** | `declared-match` |

- `status`: **`disagreement-requires-review`** (1 hallazgo) — el desacuerdo lo gestiona el mecanismo existente, no se promedia ni se oculta.
- `authorization`: `{authorizationId: r3-daf6c9be-…, mode: evidence-declared}`; `nonce` consumido una sola vez.
- `acceptance: not-accepted`, `deliveryAuthority: false`, `autoMerge: false`.
- `fixAgent: not-launched`; `fixHandoff.status: manual-triage-required`, `requiresFreshOddPlan: true`, `requiresFreshWriterConsent: true`, `writerAuthority: false`.
- Sesiones distintas (ids `01a2573d-…` frente al de la evidencia), contextos separados y veredictos cruzados: A no conocía el de B.

Cubre objetivos 11, 12, 13 y adicional 10 con evidencia real sobre el SHA del candidato revisado. El candidato fue una modificación de `README.md` en `C:\ASEN-REVIEW`.

## R23 — R2: dos Writers reales simultáneos con OpenAI (08/12/2026)

Arnés `scripts/r2-two-writers.mjs`, reutilizando `prepareParallelWorkerWorktrees`, `dispatchApprovedParallelWorkers` y el lease de escritura existentes.

| Comprobación | Resultado |
|---|---|
| Modelo | `openai/gpt-6.1-sol`, `requestedModel == effectiveModel` |
| Autenticación | `pi-config` (sin copiar credenciales) |
| Solapamiento | `overlapped: true`, 9.626 – 22.122 ms según corrida |
| Escrituras | ambos `write.ok: true`, `changedPaths: [a.txt]` / `[b.txt]`, hashes exactos |
| Repositorio origen | `cleanBefore/cleanAfter: true`, `headAfter == baseRevision` |
| Salida | 0, `problems: []`, `costUnknown: true` |

Causa del fallo previo: **no era autenticación**. El arnés limitaba la salida retenida a 60 KB, el turno RPC de Pi la excedía y el runner mataba el árbol. Corregido a los límites reales del runner (1 MB retenido, 8 MB de stream).

Cubre objetivos 05 y adicional 07 con evidencia real: dos procesos, escrituras aisladas y simultáneas, sin duplicados.

## R25 — Verificación remota del corte de coordinación

Corte: `96a672b3814652855f1801de34a43afdca075b67`. [CI](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535) registró dos causas: mensaje de bloqueo desactualizado en la prueba de partición ODD (Windows y Ubuntu), y fallo en la prueba de colisión del anfitrión Pi que determina la admisión en la matriz agregada (Windows, Ubuntu y macOS). Las 24 celdas host de Pi 1.2.0 y 1.6.0 se ejecutaron por separado y produjeron recibos, pero no convierten en verde el gate agregado. [Release Gate](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241587) pasó; Phase 0 Architecture, Pi 1.2 runtime evidence y CI rápida pasaron, y Pi Free Smoke quedó omitida. No se ejecutó aquí un ensayo de proveedor ni la aceptación integral.

## R3 — Segundo juicio real bloqueado en `dbc6a6d` (12/12/2026)

En el [job 150595671618](https://github.com/asenbanskaliev/ASEN/actions/runs/48962806614/job/150595671618), Nano Omni y Ultra detectaron el defecto sintético; Lightning inició y terminó una sola escritura. Las comprobaciones del anfitrión sobre los bytes corregidos, archivos de control y ámbito del cambio pasaron antes de la revisión posterior. La primera respuesta posterior (Nano Omni) coincidió en identidad, pero no superó el contrato de revisión. No consta qué condición concreta la rechazó; Ultra no hizo la segunda consulta. No se verificó el árbol final ni se firmaron las pruebas verdes.

El siguiente candidato acota mejor las instrucciones de formato para ambos jueces y registra sólo un código fijo de rechazo, fase y juez, sin guardar la respuesta. Se distingue el ámbito ya observado del árbol final aún no acreditado. El contrato de revisión, los permisos, las puertas de CI y la autorización por SHA no cambian. Esto no acredita por sí solo un nuevo ensayo real.

## R3 — Respuesta sin JSON válido en `37dae247` (16/12/2026)

[Ensayo real 49753451222](https://github.com/asenbanskaliev/ASEN/actions/runs/49753451222): las puertas previas y el caso sintético pasaron. El primer juez Nano Omni terminó con `stop`, contenido de razonamiento y texto e identidad declarada concordante, pero el analizador rechazó la respuesta con `invalid-json`. Una consulta de juez observada; sin segundo juez, ni Writer ni segundo juicio. Facturación no verificada; `globalFull:false`.

Se propone desactivar explícitamente el razonamiento en el cuerpo NVIDIA para esta fixture sencilla, con muestreo bajo y una única intervención en la preparación de la solicitud. Se registrará sólo una categoría de forma de texto, nunca contenido ni razonamiento. Las documentaciones de [Nano Omni](https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning/modelcard) y [Ultra](https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b/modelcard) describen este parámetro; no se presupone que garantice JSON. Sin cambio del analizador estricto, veredictos, oráculo, permisos o límites de llamadas. Pendiente nuevo ensayo autorizado por SHA.

## R4 — Alternativa NVIDIA real observada (16/12/2026)

[Ensayo 49736834669](https://github.com/asenbanskaliev/ASEN/actions/runs/49736834669/job/153215855474), SHA `1b13673a9305c5847c033e474fbf48c56a7f2844`: PASS en Pi 1.8.0. Un 429 local controlado, un cambio al puente aprobado, un consentimiento, una escritura nativa correlacionada, comprobación independiente de disco y fuente intacta. Dos respuestas NVIDIA HTTP 200 del modelo Nano Omni (606 tokens declarados); facturación no verificada. El [PR #210](https://github.com/asenbanskaliev/ASEN/pull/210) corrige diagnóstico HTTP y selección de evidencia de repetición y supera el [ensayo integral sin proveedor 49786933736](https://github.com/asenbanskaliev/ASEN/actions/runs/49786933736) en `4fb988cf7b09d0fbb1cbfd20227a5e7e10d491fa`, con cero llamadas externas. No se traslada la evidencia real al nuevo candidato ni se declara aceptación integral.
