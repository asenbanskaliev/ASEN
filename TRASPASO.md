# ASEN — Traspaso a GitHub (continuación desde ChatGPT)

**Corte de referencia verificado en GitHub:** `96a672b3814652855f1801de34a43afdca075b67` · **Rama:** `development/asen-local` · **PR:** #192
**Estado:** árbol limpio, remoto sincronizado, `globalFull:false`, `main` intacto.

## 1. Repositorio y ramas

- `main` en `3052048` (30/10). **No fusionar sin autorización.**
- Cadena de consolidación verificada sin conflictos (`git merge-tree`):
  `main ← integration/megatanda-1-3-20261123 ← megatanda-b-consolidada-20261124 (#115) ← feat/…-consolidacion-20261128 (#163) ← feat/…-integracion-p04-ctx-rpc-20261203 (#179) ← development/asen-local (#192)`.
- PRs abiertas relevantes: 163, 179, 192 (cadena), más 180–191 experimentos/pruebas.

## 2. Suites y CI

- `npx tsc --noEmit` → OK.
- Inspección de árbol: 30/30 · Proyección: 17/17 (3 skip Windows) · Workspace-review: 11/11 · Autorización de evidencia: 20/20 · Evaluación de revisión: 31/31 · Checkpoint: 11/11.
- La [CI de `96a672b`](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241535) registró fallos en partición nativa y compatibilidad Pi. El [Release Gate del mismo SHA](https://github.com/asenbanskaliev/ASEN/actions/runs/48159241587) pasó. Ninguno de estos resultados se hereda al siguiente SHA.

## 3. Rendimiento (resuelto)

- Apertura de revisión de workspace: **20 s → 6,4–7,3 s** (5 mediciones, todas <10 s).
- Causa: 1.799 `spawnSync` (3 por objeto, `check-attr` por archivo) → `cat-file --batch-check` + `--batch` por tandas.
- Se conserva: cota agregada original, `commandLimit`, `entryLimit`, 15 s, `maxBuffer`, hash de contenido de **todas** las rutas.

## 4. Ensayos reales

| Ensayo | Estado | Evidencia |
|---|---|---|
| R1 decisión natural | **PASS** | `RESULTADOS-PRUEBAS.md` R18 · `scripts/r1-natural-local.mjs` |
| R2 dos Writers | **PASS** | R23 · `scripts/r2-two-writers.mjs` (solapamiento 9,6–22,1 s; ambos `write.ok`) |
| R3 doble revisión | **PASS** | R22 · `scripts/r3-evidence-review.mjs` (A `fail`, B `pass`, `disagreement-requires-review`) |
| R4 fallo de modelo | **Simulación validada; aceptación pendiente** | [48161882700](https://github.com/asenbanskaliev/ASEN/actions/runs/48161882700), SHA `452f0a0b`: primario 429 y alternativa sintéticos en Pi; no prueba de proveedor real con Writer |
| R5 rendimiento/consumo | pendiente | requiere presupuesto |
| R6 matriz Pi con modelos | pendiente | matriz sin modelos ya en CI |

## 5. Autorización de evidencia (R3)

`ASEN_EVIDENCE_AUTHORIZATION=<ruta>` con JSON firmado (clave de recibos) que incluye `authorizationId`, `nonce` de un solo uso, `expiresAt`, `reviewPaths`, `untrackedPaths`, `requirements` y `judges` exactos. Sustituye `ui.select`/`ui.editor`/`ui.confirm` y relaja `hasUI` **solo** en modo evidencia. El informe se escribe como `<autorización>.report.json`. Sin la variable, el flujo interactivo no cambia. No concede escritura, aceptación ni merge.

## 6. Ciclo de corrección de R3 (pendiente)

El informe de R3 dejó `fixHandoff` con `requiresFreshOddPlan:true` y `requiresFreshWriterConsent:true`. Falta:
1. autorizar un plan ODD nuevo y el consentimiento Writer con el mismo mecanismo firmado (ampliar `purpose` y alcance);
2. ejecutar el agente corrector;
3. nueva revisión dual y comprobar que el hallazgo se resuelve o se rechaza con motivo.

## 7. R4 — qué falta exactamente

Con OpenAI por OAuth, ASEN exige modelo de catálogo antes de crear sesión (`pi-shared-auth-rpc.ts:29-30`), así que un id inválido muere en arranque y nunca pasa por `classifyAssistantError`. El ensayo local de `452f0a0b` valida la ruta sintética; el carril con proveedor queda pendiente. Controles de los dos carriles:
- servidor local que responda **429** tras iniciar la sesión;
- proveedor simulado en un `models.json` aislado apuntando a ese endpoint;
- alternativa NVIDIA mediante GitHub Secrets, sólo con coste adicional cero verificado; no usar OAuth personal ni Qwen;
- exigir: categoría `rate_limit`, `shouldFallback` verdadero, un único switch, una única escritura, repo origen limpio.

## 8. E4 / F

- **E4** (ensayos reales y comparación controlada): sin guion. Requiere 3 repeticiones por escenario y coste real o `unknown`.
- **F** (auditoría independiente final): sin ejecutar. No hay auditor humano; las revisiones hechas son de agentes y así deben declararse.

## 9. CodeRabbit

Se solicitaron dos revisiones. Hallazgos corregidos: publicación de recibo con enlace (no reemplazo), fixtures con `GIT_DIR` aislado, cota de recibo al escribir, identidad NTFS con **BigInt** (`native-integration-review.ts`), `.pem` de prueba admitido, `codegraph` y alias canónicos como nombres de compatibilidad. Quedan por reconfirmar en el PR los hilos menores de documentación.

## 10. Autorizaciones vigentes

- Para la continuación, sólo NVIDIA mediante GitHub Secrets, sin gasto adicional ni permisos nuevos. Qwen y el OAuth personal de OpenAI quedan excluidos.
- Camino de evidencia firmada para R3: **concedido e implementado**.
- R5/R6: **sin autorización de gasto**.
- `main`: no fusionar.

## 11. Bloqueos reales

1. **R4**: simulación validada en `452f0a0b`; falta evidencia con proveedor real y Writer. No provocar un 429 real contra un tercero; la simulación no cambia los criterios existentes de la matriz.
2. **R5/R6**: presupuesto no autorizado.
3. **F**: auditor independiente humano inexistente.
4. **CI sobre `96a672b`**: hubo fallos; se debe corregir y verificar CI y Release Gate en el nuevo SHA.

## 12. Orden óptimo de continuación

1. Corregir la CI y verificar CI y Release Gate sobre el SHA exacto resultante.
2. Mantener abiertas las filas 09 y adicional 10. Para 09, la matriz todavía exige evidencia de fallo de proveedor real y alternativa observada; el ensayo local no la sustituye. Para adicional 10, demostrar verificación real con identidades independientes y un ciclo completo de corrección y segunda revisión. No usar R4 simulado como evidencia de cierre.
3. Ciclo de corrección R3 (autorización de plan + Writer) → filas 12/13 completas.
4. Reconfirmar hilos de CodeRabbit y cerrar los resueltos con evidencia.
5. R5/R6 con presupuesto aprobado.
6. Actualizar `MATRIZ-30-OBJETIVOS.md` con estas evidencias.

Ver [registro de coordinación](COORDINACION-CIERRE-30.md) para responsables y criterios de aceptación vigentes.

## 13. Archivos y funciones clave

- Revisión: `src/review/workspace-review-projection.ts` (`captureWorkspaceReviewProjection`, `normalizeNativeGitText`, `revalidateWorkspaceReviewProjectionWorktree`), `src/review/review-tree-inspection.ts` (`batchReadObjects`, `inspectTree`), `src/review/review-session.ts`, `src/review/workspace-review-session.ts` (`openWorkspaceReview`).
- Evidencia: `src/review/evidence-authorization.ts`, `src/review/ordinary-review-command.ts` (guards y sustituciones).
- Fallback: `src/runtime/lifecycle/model-fallback-policy.ts`, `src/agents/pi-process-runner.ts`.
- Arneses: `scripts/r1-natural-local.mjs`, `r2-two-writers.mjs`, `r3-evidence-review.mjs`, `r4-model-fallback.mjs`, `bench-open-workspace-review.mts`.
- Registros: `ESTADO-DESARROLLO.md`, `MATRIZ-30-OBJETIVOS.md`, `RESULTADOS-PRUEBAS.md` (R1–R24), `PENDIENTES.md`, `PLAN-CONSOLIDACION.md`, `INFORME-MEGATANDAS.md`, `docs/decisions/ADR-0003`, `ADR-0004`.
