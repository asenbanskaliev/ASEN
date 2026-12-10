import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Observador ESM de los ensayos de terminal de CI.
import {createPtyScreen} from "../scripts/pi-pty-screen-cells.mjs";

test("ConPTY: el título y los controles llegan en deltas de una misma fila",()=>{
 const screen=createPtyScreen(105,42);
 // Reproducción sintética de geometría/fragmentación, no bytes recuperados
 // del job de Windows: su log sólo conservó texto sin controles ANSI.
 screen.feed("\x1b[?1049h\x1b[36;1H[Panel] · ▸ Panel ASEN");
 assert.deepEqual(screen.find("[Panel]"),{x:1,y:36});
 const before=screen.mark();
 screen.feed("\x1b[H\x1b[38;2;169;184;255mPanel · TODOS  [p Per");
 screen.feed("files]\x1b[92");
 assert.deepEqual(screen.find("[p Perfiles]",before),{x:16,y:1});
 assert.equal(screen.find("[Esc · Volver]",before),undefined);
 screen.feed("G\x1b[0m[Esc · Volver]\x1b[");
 screen.feed("2;1f > ▾ TODOS");
 assert.deepEqual(screen.find("Panel · TODOS",before),{x:1,y:1});
 assert.deepEqual(screen.find("[Esc · Volver]",before),{x:92,y:1});
 assert.equal(screen.find("[Panel]",before),undefined);
});

test("No se reutilizan posiciones previas al resize o borradas por el host",()=>{
 const screen=createPtyScreen(105,42);
 screen.feed("\x1b[HPanel · TODOS  [p Perfiles]\x1b[1;92H[Esc · Volver]\x1b[37;1Hborrador-ASEN2$");
 const resized=screen.mark();
 screen.resize(58,15);
 assert.equal(screen.find("[Esc · Volver]"),undefined);
 assert.equal(screen.find("borrador-ASEN2$"),undefined);
 assert.equal(screen.find("[p Perfiles]",resized),undefined);
 screen.feed("\x1b[2J\x1b[HPanel · TODOS  [p Perfiles]\x1b[17C[Esc · Volver]\x1b[11dborrador-ASEN2$");
 assert.deepEqual(screen.find("[Esc · Volver]",resized),{x:45,y:1});
 screen.feed("\x1b[11;1Hborrador-ASEN2$");
 assert.deepEqual(screen.find("borrador-ASEN2$",resized),{x:1,y:11});
 screen.feed("\x1b[H\x1b[2K");
 assert.equal(screen.find("[p Perfiles]"),undefined);
 assert.equal(screen.find("[Esc · Volver]"),undefined);
});

test("La rueda revela celdas dibujadas nuevas y el clic apunta al prefijo de sección",()=>{
 const screen=createPtyScreen(58,15);
 screen.feed("\x1b[7;1H   ▾ REVIEW");
 const scrolled=screen.mark();
 screen.feed("\x1b[H\x1b[6B\x1b[2K   ▾ INTEGRATIONS");
 assert.deepEqual(screen.find("▾ INTEGRATIONS",scrolled),{x:4,y:7});
 const folded=screen.mark();
 screen.feed("\x1b[4G\x1b[1D\x1b[C▸");
 assert.equal(screen.find("▾ INTEGRATIONS"),undefined);
 assert.deepEqual(screen.find("▸ INTEGRATIONS",folded),{x:4,y:7});
});

test("Los anchos del terminal y OSC partidos no falsean la coordenada del botón",()=>{
 const screen=createPtyScreen(40,6);
 screen.feed("\x1b]0;título ajeno [Panel]");
 assert.equal(screen.find("[Panel]"),undefined);
 screen.feed("\x07\x1b[H界 [Panel]");
 assert.deepEqual(screen.find("[Panel]"),{x:4,y:1});
});

test("Descarta OSC largos entre fragmentos hasta BEL o ST sin pintar controles falsos",()=>{
 for(const ending of ["\x07","\x1b\\"]){
  const screen=createPtyScreen(40,6);
  screen.feed("\x1b]0;"+"x".repeat(17_000));
  screen.feed("[Panel]");
  assert.equal(screen.find("[Panel]"),undefined);
  for(const char of ending)screen.feed(char);
  screen.feed("real [Panel]");
  assert.deepEqual(screen.find("[Panel]"),{x:6,y:1});
  assert.equal(screen.lines()[0],"real [Panel]");
 }
});

test("Encuentra grafemas anchos y combinados en las mismas celdas que escribe",()=>{
 const screen=createPtyScreen(40,6);
 screen.feed("界 e\u0301 👩‍💻 [Panel]");
 assert.deepEqual(screen.find("界 e\u0301 👩‍💻 [Panel]"),{x:1,y:1});
 assert.deepEqual(screen.find("[Panel]"),{x:9,y:1});
 const prior=screen.mark();
 screen.feed("\x1b[9G[Panel]");
 assert.deepEqual(screen.find("界 e\u0301 👩‍💻 [Panel]",prior),{x:1,y:1});
});
