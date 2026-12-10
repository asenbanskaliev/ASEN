import assert from "node:assert/strict";
import test,{type TestContext} from "node:test";
import {mkdir,mkdtemp,readFile} from "node:fs/promises";
import path from "node:path";
import {Theme,VERSION,type ThemeToken,type ThemeBg} from "@earendil-works/pi-coding-agent";
import {visibleWidth} from "../src/runtime/responsive-layout.js";
const stripTerminalSequences=(text:string)=>text.replace(/\x1b\[[0-9;]*m/gu,"");
import {createAsenExtension} from "../extensions/asen.js";
import {renderT11CompactFallback} from "../src/runtime/ui/m1-readonly-rail.js";

function baseTheme(){
 const fgNames="accent border borderAccent borderMuted success error warning muted dim text thinkingText scrollbarTrack scrollbarThumb searchMatchText userMessageText customMessageText customMessageLabel toolTitle toolOutput mdHeading mdLink mdLinkUrl mdCode mdCodeBlock mdCodeBlockBorder mdQuote mdQuoteBorder mdHr mdListBullet toolDiffAdded toolDiffRemoved toolDiffContext syntaxComment syntaxKeyword syntaxFunction syntaxVariable syntaxString syntaxNumber syntaxType syntaxOperator syntaxPunctuation thinkingOff thinkingMinimal thinkingLow thinkingMedium thinkingHigh thinkingXhigh thinkingMax bashMode".split(" ");
 const bgNames:ThemeBg[]=["selectedBg","searchMatchBg","userMessageBg","customMessageBg","toolPendingBg","toolSuccessBg","toolErrorBg"];
 return new Theme(Object.fromEntries(fgNames.map(k=>[k,"#ABCDEF"])) as Record<Exclude<ThemeToken,ThemeBg>,string>,Object.fromEntries(bgNames.map(k=>[k,"#203040"])) as Record<ThemeBg,string>,"truecolor",{name:"system",appearance:"dark"});
}
async function fixture(t:TestContext,{allowFullscreenFooter=false}={}){
 // Portable default; this session supplies its explicitly owned audit root.
 const scratch=path.resolve(process.env.ASEN_TEST_ROOT??".cache");
 await mkdir(scratch,{recursive:true});
 const root=await mkdtemp(path.join(scratch,"focus-extension-")),home=path.join(root,"home"),project=path.join(root,"project");
 await Promise.all([mkdir(home),mkdir(project)]);
 const isolated={HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:path.join(root,"config"),XDG_CACHE_HOME:path.join(root,"cache"),XDG_DATA_HOME:path.join(root,"data"),TMPDIR:path.join(root,"tmp"),TMP:path.join(root,"tmp"),TEMP:path.join(root,"tmp"),ASEN_NO_SKILL_REGISTRY:"1"};
 const prior=new Map(Object.keys(isolated).map(k=>[k,process.env[k]]));
 for(const [key,value] of Object.entries(isolated)){if(key!=="ASEN_NO_SKILL_REGISTRY")await mkdir(value,{recursive:true});process.env[key]=value;}
 const commands=new Map<string,any>(),events=new Map<string,Function[]>(),statuses=new Map<string,string|undefined>(),widgets=new Map<string,string[]|undefined>(),themeWrites:unknown[]=[],headers:any[]=[];
 const footerCalls:("instalar"|"restaurar")[]=[];
 let footer:{dispose?():void}|undefined,current=baseTheme(),effects=0,rejectTheme=false;
 let settings:unknown={};
 const pi={registerCommand(name:string,command:any){commands.set(name,command);},registerTool(){},on(name:string,fn:Function){events.set(name,[...(events.get(name)??[]),fn]);},getFlag(){return false;},getSettings(){return settings;},getCommands(){return [];},getAllTools(){return [];},setModel(){effects++;return false;},sendMessage(){effects++;}};
 const ui:any={get theme(){return current;},notify(){},setStatus(k:string,v:string|undefined){statuses.set(k,v);},setWidget(k:string,v:string[]|undefined){widgets.set(k,v);},
  setTheme(value:unknown){themeWrites.push(value);assert.ok(value instanceof Theme,"only runtime instances, never persisted names");if(rejectTheme)return {success:false,error:"unavailable"};current=value;return {success:true};},
  setHeader(factory:any){headers.push(factory);},
  setFooter(factory:((...args:any[])=>{dispose?():void})|undefined){
   footerCalls.push(factory?"instalar":"restaurar");footer?.dispose?.();
   footer=factory?.({},current,{getGitBranch:()=>null,getExtensionStatuses:()=>new Map()});
  },
  confirm(){effects++;return false;},
 };
 const ctx:any={cwd:project,mode:"tui",hasUI:true,model:{provider:"p",id:"m"},thinkingLevel:"high",getContextUsage:()=>({tokens:20,contextWindow:100,percent:20}),sessionManager:{getSessionId:()=>"focus-session"},ui};
 createAsenExtension({homeDir:()=>home,packageRoot:root,registryLifecycle:{watch:()=>({close(){}})},autoAdvancePlans:false,enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,enableMemoryRuntime:false})(pi);
 const emit=async(name:string)=>{for(const fn of events.get(name)??[])await fn({},ctx);};
 t.after(async()=>{try{await emit("session_shutdown");assert.equal(effects,0,"no model, consent or message effects");if(!allowFullscreenFooter)assert.deepEqual(footerCalls,[],"un host no fullscreen no sustituye el pie");}finally{for(const [key,value] of prior){if(value===undefined)delete process.env[key];else process.env[key]=value;}}});
 return {ctx,commands,emit,themeWrites,headers,statuses,widgets,footerCalls,theme:()=>current,rejectTheme(){rejectTheme=true;},setSettings(value:unknown){settings=value;}};
}
test("public TUI startup applies an in-memory Nocturno theme and truthful compact header without changing host facts",async t=>{
 const f=await fixture(t),original=f.theme(),before=JSON.stringify(original.colors);
 await f.emit("session_start");
 assert.equal(f.themeWrites.length,1);assert.equal(f.theme().name,"ASEN-Nocturno");
 assert.equal(JSON.stringify(original.colors),before,"base theme stays intact");
 assert.equal(f.headers.length,1);
 const header=f.headers[0]({setLayoutRoot(){assert.fail("must not take host transcript root");}},f.theme());
 const version=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8")).version;
 for(const width of [1,6,20,80,160]){
  const lines=header.render(width).map(stripTerminalSequences);
  assert.ok(lines.every((s:string)=>visibleWidth(s)<=width));
  if(width===160){assert.match(lines.join("\n"),/π ASEN/u);assert.ok(lines.join("\n").includes("v"+version));assert.ok(lines.join("\n").includes("Pi "+VERSION));assert.doesNotMatch(lines.join("\n"),/p\/m|responding|cost/u);}
 }
 const status=stripTerminalSequences(f.statuses.get("asen:host")??"");
 assert.equal(status,"! hijos no disponibles · modelo p/m · high · ctx 20% · compact. ? · respuesta ? · /asen-panel",
  "Antes de leer los diarios hijos no se debe inventar que hay cero Workers");
 assert.doesNotMatch(status,/0 (?:Workers|hijos)|aceptado|PASS/iu);
 assert.equal(f.ctx.model.provider,"p");
 assert.equal(f.ctx.model.id,"m");
 assert.equal(f.ctx.thinkingLevel,"high");
 header.invalidate();
});
test("non-TUI and missing optional UI support retain previous startup/status behaviour",async t=>{
 const f=await fixture(t);
 f.ctx.mode="rpc";await f.emit("session_start");
 f.ctx.mode="print";f.ctx.hasUI=false;await f.emit("session_start");
 assert.deepEqual(f.themeWrites,[]);assert.deepEqual(f.headers,[]);
 assert.equal(f.statuses.get("asen:host"),undefined);
 f.ctx.mode="tui";f.ctx.hasUI=true;delete f.ctx.ui.setTheme;delete f.ctx.ui.setHeader;
 await f.emit("session_start");assert.deepEqual(f.themeWrites,[]);assert.deepEqual(f.headers,[]);
});
test("el inicio conserva la elección explícita de tema y mantiene la cabecera",async t=>{
 const f=await fixture(t),original=f.theme();
 f.setSettings({theme:"system"});
 await f.emit("session_start");
 assert.deepEqual(f.themeWrites,[]);
 assert.equal(f.theme(),original);
 assert.equal(f.headers.length,1);
});
test("a refused runtime theme preserves the theme and still installs the independent header",async t=>{
 const f=await fixture(t),original=f.theme();f.rejectTheme();
 await f.emit("session_start");
 assert.equal(f.themeWrites.length,1);assert.equal(f.theme(),original);assert.equal(f.headers.length,1);
});
test("el panel conserva el tema y reserva las filas de chat con altura dinámica",async t=>{
 const f=await fixture(t),terminal={rows:17},options:unknown[]=[];
 let closes=0,painted=0;
 const theme=f.theme(),fg=theme.fg.bind(theme);
 theme.fg=(role,text)=>{painted++;return fg(role,text);};
 f.ctx.ui.custom=async(factory:any,config:any)=>{
  options.push(config);
  const panel=factory({terminal,requestRender(){}},theme,undefined,()=>{closes++;});
  for(const rows of [17,7,3,2,1,20]){
   terminal.rows=rows;
   const lines=panel.render(80);
   assert.ok(lines.length<=Math.max(1,rows-7),"actual terminal height "+rows);
   assert.ok(lines.every((s:string)=>visibleWidth(stripTerminalSequences(s))<=80));
  }
  assert.ok(painted>0,"public factory theme must reach the renderer");
  assert.match(panel.render(80)[0],/\x1b\[/u,"styling remains after fitting");
  panel.handleInput("q");
 };
 const result=await f.commands.get("asen-panel").handler("",f.ctx);
 assert.match(String(result),/closed/u);assert.equal(closes,1);
 assert.deepEqual(options,[{overlay:true,overlayOptions:{anchor:"top-left",width:"100%",margin:{bottom:7}}}]);
});

test("T11: Pi sin lateral nativo no dibuja falsa columna encima del editor",async t=>{
 const fixtureHost=await fixture(t);
 await fixtureHost.emit("session_start");
 assert.equal(fixtureHost.widgets.get("asen:m1-rail"),undefined,
  "El widget anterior no debe simular la reserva de 53 columnas");
 const active=fixtureHost.widgets.get("asen-live-work");
 assert.ok(active&&active.length===1,"El host sin árbol conserva solo una fila");
 assert.match(active[0]??"",/\/asen-panel/u);
 assert.doesNotMatch(active.join("\n"),/TODOS[\s\S]*AGENTS/u);
 for(const width of [12,24,40,80,139,140,180]){
  const compact=renderT11CompactFallback({todos:[],agents:[],jobs:[]},width);
  assert.ok(visibleWidth(compact)<=width);
  assert.match(compact,/\/asen-panel$/u);
  assert.doesNotMatch(compact,/No tasks in this session|50 columnas|hijos activos/u);
  for(const agents of [[],[{id:"act",role:"worker",state:"running",updatedAt:"2026-11-17T00:00:00Z"}]]){
   const line=renderT11CompactFallback({todos:[],agents:agents as any,jobs:[]},width);
   assert.ok(visibleWidth(line)<=width);
   assert.match(line,/\/asen-panel$/u,"El comando no se recorta con actividad observada");
  }
 }
});

test("fullscreen top separa identidad, contexto y alertas del pie; recolocar es reversible",async t=>{
 const f=await fixture(t,{allowFullscreenFooter:VERSION==="1.8.0"}),host={mode:"fullscreen",requestRender(){redraws++;}};
 let redraws=0,header:any;
 f.ctx.ui.setHeader=(factory:any)=>{header=factory(host,f.theme());};
 await f.emit("session_start");
 const headerText=()=>header.render(105).map(stripTerminalSequences).join("\n");
 const status=()=>stripTerminalSequences(f.statuses.get("asen:host")??"");
 assert.match(headerText(),/project.*Modelo p\/m.*Contexto 20%/u);
 assert.doesNotMatch(headerText(),/Coste|Listo para empezar/u);
 assert.match(status(),/hijos no disponibles.*\/asen-panel/u);
 assert.doesNotMatch(status(),/p\/m|ctx 20%|coste\/uso/u);
 assert.deepEqual(f.footerCalls,VERSION==="1.8.0"?["instalar"]:[],"sólo Pi fullscreen compatible instala el pie");
 const before=redraws;
 await f.emit("model_select");
 assert.equal(redraws,before,"un evento sin cambios no solicita redibujar el encabezado");
 f.ctx.model.id="m-nuevo";
 await f.emit("model_select");
 assert.equal(redraws,before+1,"un cambio visible solicita sólo un redibujado");
 assert.match(headerText(),/Modelo p\/m-nuevo/u);
 await f.commands.get("asen-mode").handler("yolo",f.ctx);
 assert.match(status(),/modo YOLO/u,"el aviso del modo permanece en el pie");
 assert.doesNotMatch(headerText(),/YOLO/u);
 for(const placement of ["split","below-input"]){
  const customize=f.commands.get("asen-customize");
  await customize.handler("header "+placement,f.ctx);
  assert.equal(headerText(),placement==="split"?"π ASEN":"");
  assert.match(status(),/modelo p\/m-nuevo/u);
  const moved=f.widgets.get("asen:t11-chrome")?.map(stripTerminalSequences).join("\n");
  assert.match(moved??"",/Pi /u);
 }
 await f.commands.get("asen-customize").handler("header top",f.ctx);
 assert.match(headerText(),/Modelo p\/m-nuevo/u);
 assert.doesNotMatch(status(),/p\/m-nuevo/u);
 assert.equal(f.widgets.get("asen:t11-chrome"),undefined);
 await Promise.resolve();
 assert.deepEqual(f.footerCalls,VERSION==="1.8.0"?["instalar","restaurar","instalar"]:[],
  "al cambiar disposición se restaura el pie y sólo top lo vuelve a instalar");
});
