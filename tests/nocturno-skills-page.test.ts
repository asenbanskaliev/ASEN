import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {createNocturnoSkillsPage,projectSkillPage,skillDraftCommand,type SkillPageRow} from "../src/runtime/ui/nocturno-skills-page.js";
import {visibleWidth} from "../src/runtime/responsive-layout.js";

const route=(origin:string)=>path.resolve(origin,"SKILL.md");
const host=(name:string,where=route(name),description="Ayuda",scope="user")=>({name:"skill:"+name,description,source:"skill",sourceInfo:{path:where,origin:"top-level",scope}});
const index=(name:string,where=route(name))=>({name,path:where,description:"Catálogo",sourceId:"project",scope:"project" as const});
const settings={entries:[index("alfa",route("project")),index("disco")],manualOnlyPaths:[route("user")],skipped:[]};
const live=()=>[host("alfa",route("user")),host("pi")];
test("distingue la ruta nativa, duplicada, catálogo y modo manual por ruta exacta",()=>{
 let reads=0;
 const model=projectSkillPage(()=>{reads++;return live();},settings);
 assert.equal(reads,1);
 const [alfa,local,pi]=model.rows;
 assert.deepEqual(alfa,{name:"alfa",description:"Ayuda",native:{path:route("user"),origin:"Usuario"},catalog:{path:route("project"),origin:"Proyecto"},duplicate:true,manualOnly:true});
 assert.equal(local?.native,undefined);assert.equal(pi?.catalog,undefined);
 assert.equal(projectSkillPage(live,{...settings,manualOnlyPaths:[route("project")]}).rows[0]?.manualOnly,false);
 assert.equal(projectSkillPage(()=>null,settings).nativeObserved,false);
 assert.equal(projectSkillPage(()=>{throw Error("sin Pi")},settings).catalogObserved,true);
});
test("el borrador requiere una ruta Pi actual, inequívoca y la entrada vacía",()=>{
 const view=projectSkillPage(live,settings),picked=view.rows[0]!;
 assert.equal(skillDraftCommand(picked,view,""),"/skill:alfa ");
 for(const draft of ["trabajo en curso"," ","\n",null,undefined])assert.equal(skillDraftCommand(picked,view,draft),undefined);
 assert.equal(skillDraftCommand(view.rows[1]!,view,""),undefined);
 assert.equal(skillDraftCommand(picked,projectSkillPage(()=>[host("alfa")],undefined),""),undefined);
 assert.equal(skillDraftCommand(picked,projectSkillPage(()=>[...live(),host("alfa")],undefined),""),undefined);
 assert.equal(skillDraftCommand(picked,projectSkillPage(()=>[...live(),...Array(512).fill({})],undefined),""),undefined);
 assert.equal(skillDraftCommand(picked,projectSkillPage(()=>[{...host("alfa",route("user")),source:"prompt"}],undefined),""),undefined);
});
const keys={matches(data:string,key:string){return ({ "tui.select.confirm":"\r","tui.select.up":"\x1b[A","tui.select.down":"\x1b[B","tui.editor.deleteCharBackward":"\x7f"} as Record<string,string>)[key]===data;}};
const theme={bg:(_role:string,text:string)=>text,fg:(_role:string,text:string)=>text,bold:(text:string)=>text};
test("buscador, teclado y ratón ignoran un marco antiguo, no activan catálogo y se pueden cancelar",()=>{
 const choices:(SkillPageRow|undefined)[]=[];let current=true,height=14;
 const view=projectSkillPage(live,settings),newPage=()=>createNocturnoSkillsPage(view,{theme,keys,rows:()=>height,current:()=>current,redraw(){},complete:value=>choices.push(value)});
 const p=newPage();
 let frame=p.render(60);assert.match(frame.join("\n"),/Sólo manual/);assert.match(frame.join("\n"),/Sólo catálogo/);
 for(const ch of "disco")p.handleInput(ch);p.handleInput("\r");assert.equal(choices.length,0);
 frame=p.render(60);assert.match(frame.join("\n"),/disco/);p.handleInput("\r");assert.equal(choices.length,0);
 for(const ch of "disco"){void ch;p.handleInput("\x7f");}frame=p.render(60);
 const y=frame.findIndex(line=>line.includes(" › alfa"));
 const click={type:"click",button:"left",x:4,y,width:60,height} as Parameters<typeof p.handleMouse>[0];
 assert.equal(p.handleMouse({...click,width:40}),undefined);assert.equal(p.handleMouse({...click,type:"press"})?.handled,true);
 assert.equal(choices.length,0);p.handleMouse(click);assert.equal(choices[0]?.name,"alfa");
 const stale=newPage();stale.render(60);current=false;stale.handleInput("\r");assert.equal(choices.length,2);assert.equal(choices[1],undefined);
 current=true;height=6;
 const tiny=newPage();tiny.render(12);tiny.handleInput("\x1b");assert.equal(choices.length,3);
});
test("fuzzing reproducible: 480 entradas con Unicode y controles, límites y separación de ruta/acción",()=>{
 const chars=["🙂","e\u0301","\x1b[31m","\x07","\u202e","\u009b","\n","漢","\uD800","┼","/","x"," "];
 let seed=104731;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 for(let i=0;i<480;i++){
  const payload=Array.from({length:1+random()%180},()=>chars[random()%chars.length]).join("");
  const input=[host("valida",route("ok"),payload),host("mal"+payload,route("bad"),payload),host("ruta",route("bad")+payload,payload)];
  const view=projectSkillPage(()=>input,undefined);
  const width=1+random()%160,height=1+random()%36;
  const page=createNocturnoSkillsPage(view,{theme,keys,rows:()=>height,current:()=>true,redraw(){},complete(){}});
  const lines=page.render(width);
  assert.equal(lines.length,height);
  for(const line of lines){
   assert.ok(visibleWidth(line)<=width);
   assert.doesNotMatch(line,/[\p{Cc}\p{Cf}\p{Cs}]/u);
  }
  assert.equal(skillDraftCommand(view.rows.find(v=>v.name==="valida")!,view,"mi texto"),undefined);
  for(const row of view.rows)assert.match(row.name,/^[a-z0-9][a-z0-9-]{0,63}$/u);
 }
});

test("lectura de frontmatter conserva el manual real y no convierte texto en booleano",async t=>{
 const {mkdtemp,mkdir,writeFile,rm,realpath}=await import("node:fs/promises");
 const {tmpdir}=await import("node:os");
 const {discoverSkills}=await import("../src/skills/discovery.js");
 const root=await mkdtemp(path.join(tmpdir(),"asen-skills-manual-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const files=[];
 for(const [name,value] of [["manual","true"],["texto",'"true"'],["automatica","false"]]){
  const dir=path.join(root,name!);await mkdir(dir);
  const target=path.join(dir,"SKILL.md");
  await writeFile(target,"---\nname: "+name+"\ndescription: Descripción de ejemplo\ndisable-model-invocation: "+value+"\n---\nTexto\n");
  files.push(await realpath(target));
 }
 const result=await discoverSkills([{id:"prueba",scope:"project",root}]);
 assert.deepEqual(result.manualOnlyPaths,[files[0]]);
 assert.equal(result.entries.length,3);
});

test("el comando preserva borrador, sesión y ruta cuando cambian durante la página",async()=>{
 const {createAsenExtension}=await import("../extensions/asen.js");
 const handlers=new Map<string,(...args:any[])=>unknown>();
 let commands=live(),sent=0,reads=0,session="s1",text="mi borrador",changed:"session"|"route"|undefined;
 const saved:string[]=[];
 createAsenExtension()({
  registerCommand:(name,command)=>handlers.set(name,command.handler),
  getCommands:()=>{reads++;return commands;},
  sendUserMessage:()=>{sent++;},sendMessage:()=>{sent++;},
 });
 const ctx={cwd:process.cwd(),mode:"tui",hasUI:true,sessionManager:{getSessionId:()=>session},
  ui:{getEditorText:()=>text,setEditorText:(value:string)=>{text=value;saved.push(value);},notify:()=>{},
   custom:async(factory:(...args:any[])=>ReturnType<typeof createNocturnoSkillsPage>)=>{
    let result:SkillPageRow|undefined;
    const page=factory({terminal:{rows:14},requestRender(){}},theme,keys,(value:SkillPageRow)=>result=value);
    page.render(90);page.handleInput("\r");
    if(changed==="session")session="s2";if(changed==="route")commands=[host("alfa")];
    return result;
   }}};
 const cmd=handlers.get("asen-skill-registry")!;
 await cmd("browse alfa",ctx);assert.equal(text,"mi borrador");assert.equal(reads,2);
 text="";changed="route";await cmd("browse alfa",ctx);assert.equal(text,"");
 commands=live();changed="session";await cmd("browse alfa",ctx);assert.equal(text,"");
 changed=undefined;await cmd("browse alfa",ctx);assert.equal(text,"/skill:alfa ");
 commands=Array.from({length:65},(_,i)=>host("prueba-"+i));
 const headless=await cmd("browse prueba",{...ctx,hasUI:false,mode:"rpc"}) as {limitado:boolean;skills:unknown[]};
 assert.equal(headless.limitado,true);assert.equal(headless.skills.length,64);
 assert.deepEqual(saved,["/skill:alfa "]);assert.equal(sent,0);
});
