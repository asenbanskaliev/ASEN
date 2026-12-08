# ADR-0004 — Independencia de la doble revisión

**Estado:** aceptado e implementado · **Fecha:** 08/12/2026 · **Ámbito:** `judgment-day`, `native-integration-review`

## Contexto

La doble revisión se definió exigiendo identidades de modelo distintas y, en una tanda posterior, **proveedores** distintos. Esa exigencia impedía usar dos modelos distintos del mismo proveedor —el caso más habitual cuando solo hay un fabricante configurado— y confundía «proveedor» con «fabricante».

## Decisión

**Por defecto** se aceptan dos modelos distintos del **mismo fabricante** si se cumplen todas estas condiciones:

1. Son modelos realmente distintos: la identidad (`provider` + `id`) difiere; no se admiten alias del mismo modelo.
2. Cada juez usa agente y sesión independientes (`runIndependentPiReview` por juez, sin herramientas).
3. Ningún juez conoce el veredicto del otro: Judge B sólo arranca después de completarse Judge A y no recibe su resultado.
4. Ambos resultados quedan registrados en el informe, con su identidad y consumo observado.
5. Los desacuerdos se gestionan con el mecanismo existente (`disagreement-requires-review`, handoff de Fix, corrección acotada).

**Exigir fabricantes distintos es opt-in** y sólo se activa con
`ASEN_REQUIRE_VENDOR_DIVERSITY=1`. La comparación usa `reviewModelVendor`, que agrupa identificadores del mismo fabricante (`openai` y `openai-codex` → `openai`; `qwen-cloud` → `alibaba`; desconocidos son su propio fabricante).

## Motivación del opt-in

Dos modelos del mismo fabricante comparten fallo correlacionado: una caída, un cambio de política o un sesgo del proveedor afecta a ambos. Quien exige independencia real entre fabricantes debe declararlo; forzarlo siempre hace inutilizable la doble revisión con un solo fabricante disponible.

## Consecuencias

- R3 puede ejecutarse con dos modelos distintos de OpenAI.
- El recibo y el checkpoint registran la identidad de cada juez; el informe declara la evidencia de identidad.
- `ASEN_REQUIRE_VENDOR_DIVERSITY=1` aplica a la ruta ordinaria y a la nativa, incluida la recuperación del checkpoint.

## Evidencia

- `tests/judgment-day.test.ts`: mismo fabricante con modelos distintos se acepta por defecto; con el requisito activo se rechaza **antes** de llamar al modelo; fabricantes distintos se aceptan.
- `src/review/model-identity.ts`: `reviewModelVendor`.
