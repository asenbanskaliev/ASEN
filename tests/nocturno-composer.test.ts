import assert from "node:assert/strict";
import test from "node:test";
import type {KeybindingsManager,ExtensionContext} from "@earendil-works/pi-coding-agent";
import {stripTerminalSequences,visibleWidth,type EditorTheme,type TUI} from "@earendil-works/pi-tui";
import {NocturnoComposer,installNocturnoComposer} from "../src/runtime/ui/nocturno-composer.js";
import {createAsenNocturnoTheme} from "../src/runtime/ui/nocturno-theme.js";

const theme=createAsenNocturnoTheme({getColorMode:()=>"truecolor"});
const editorTheme={borderColor:(s:string)=>theme.fg("border",s)} as EditorTheme;
const tui={terminal:{rows:24,columns:58},requestRender(){}} as unknown as TUI;
const keys={matches:()=>false} as unknown as KeybindingsManager;
type Factory=Parameters<ExtensionContext["ui"]["setEditorComponent"]>[0];

test("Nocturno dibuja un marco de tres filas y no altera cursor, texto o ancho",()=>{
 const editor=new NocturnoComposer(tui,editorTheme,keys,()=>theme);
 editor.focused=true;editor.setText("Revisa este cambio 👩‍💻");
 for(const columns of [15,16,24,58,105,160]){
  const lines=editor.render(columns);
  assert.match(stripTerminalSequences(lines[0]!),/^╶─ › Mensaje /u);
  assert.equal(visibleWidth(lines[0]!),columns);
  assert.equal(visibleWidth(lines.at(-1)!),columns);
  assert.match(stripTerminalSequences(lines.at(-1)!),/╴$/u);
 }
 editor.handleInput("\u001b[200~segunda línea\u001b[201~");
 assert.equal(editor.getText(),"Revisa este cambio 👩‍💻segunda línea");
 assert.equal(editor.embedWorkingStatus,true);
});

test("el estado real y el desbordamiento conservan los bordes de Pi",()=>{
 const editor=new NocturnoComposer(tui,editorTheme,keys,()=>theme);
 const indicator={
  renderInBorder:()=>"Trabajo en curso",
  renderSpinnerInBorder:()=>"·",
 } as unknown as NonNullable<Parameters<NocturnoComposer["setWorkingStatusIndicator"]>[0]>;
 editor.setWorkingStatusIndicator(indicator);
 assert.match(stripTerminalSequences(editor.render(58)[0]!),/Trabajo en curso/u);
 assert.doesNotMatch(stripTerminalSequences(editor.render(58)[0]!),/Mensaje/u);
 editor.setWorkingStatusIndicator(undefined);
 assert.match(stripTerminalSequences(editor.render(58)[0]!),/Mensaje/u);
 assert.doesNotMatch(stripTerminalSequences(editor.render(10)[0]!),/Mensaje/u);
 editor.setText(Array.from({length:31},(_,i)=>"Línea "+i).join("\n"));
 assert.match(stripTerminalSequences(editor.render(58)[0]!),/↑/u);
 for(let i=0;i<30;i++)editor.handleInput("\u001b[A");
 assert.match(stripTerminalSequences(editor.render(58).at(-1)!),/↓/u);
});

test("Nocturno no disfraza el modo de shell que señala Pi",()=>{
 const editor=new NocturnoComposer(tui,editorTheme,keys,()=>theme);
 editor.borderColor=value=>theme.fg("bashMode",value);
 assert.deepEqual([editor.render(58)[0],editor.render(58).at(-1)],
  [theme.fg("bashMode","─".repeat(58)),theme.fg("bashMode","─".repeat(58))]);
});

test("un cambio de tema retira el marco sin reconstruir el editor",()=>{
 let active:typeof theme|undefined=theme;
 const editor=new NocturnoComposer(tui,editorTheme,keys,()=>active);
 editor.setText("un borrador");
 editor.handleInput("\u001b[D");
 active=undefined;
 assert.doesNotMatch(stripTerminalSequences(editor.render(58)[0]!),/Mensaje/u);
 editor.handleInput("%");
 assert.equal(editor.getText(),"un borrado%r");
 active=theme;
 assert.match(stripTerminalSequences(editor.render(58)[0]!),/Mensaje/u);
});

test("instala sólo en eventos seguros de Pi 1.8 sin editor ajeno ni borrador",()=>{
 let factory:Factory,text="",calls=0;
 const ui={theme,getEditorText:()=>text,getEditorComponent:()=>factory,
  setEditorComponent(next:Factory){calls++;factory=next;}};
 for(const [version,reason] of [["1.6.0","startup"],["1.8.0","session_start"],["1.8.0",undefined]] as const)
  assert.equal(installNocturnoComposer(ui,version,reason),false);
 assert.equal(installNocturnoComposer({theme},"1.8.0","startup"),false);
 text="borrador";
 assert.equal(installNocturnoComposer(ui,"1.8.0","reload"),false);
 text="";
 assert.equal(installNocturnoComposer(ui,"1.8.0","startup"),true);
 assert.equal(installNocturnoComposer(ui,"1.8.0","reload"),false);
 assert.equal(calls,1);
 assert.ok(factory?.(tui,editorTheme,keys) instanceof NocturnoComposer);
 const other:NonNullable<Factory>=()=>new NocturnoComposer(tui,editorTheme,keys,()=>undefined);
 factory=other;
 assert.equal(installNocturnoComposer(ui,"1.8.0","startup"),false);
 assert.equal(factory,other);
 assert.equal(calls,1);
});

test("Grafito enfocado resalta el punto de entrada sin cambiar celdas, texto o cursor",()=>{
 const editor=new NocturnoComposer(tui,editorTheme,keys,()=>theme);
 editor.setText("Texto del usuario");
 editor.handleInput("\u001b[D");
 editor.focused=true;
 const top=editor.render(58)[0]!;
 assert.ok(top.includes(theme.fg("accent",theme.bold("›")+" ")));
 assert.ok(top.includes(theme.fg("text","Mensaje")));
 assert.ok(top.endsWith(theme.fg("border"," "+"─".repeat(44)+"╴")));
 editor.focused=false;
 const blurred=editor.render(58)[0]!;
 assert.ok(blurred.includes(theme.fg("muted","› ")));
 assert.equal(stripTerminalSequences(blurred),stripTerminalSequences(top));
 editor.focused=true;
 editor.handleInput("X");
 assert.equal(editor.getText(),"Texto del usuariXo");
});
