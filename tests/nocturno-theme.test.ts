import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {Theme} from "@earendil-works/pi-coding-agent";
import {colorToHex} from "@earendil-works/pi-tui";
import {ASEN_NOCTURNO,applyAsenNocturnoDefault,createAsenNocturnoTheme,prepareAsenNocturnoRebindRepair} from "../src/runtime/ui/nocturno-theme.js";

const fixture=Object.freeze({name:"system",getColorMode:()=>"truecolor" as const});
const hex=(theme:Theme,role:keyof Theme["colors"])=>colorToHex(theme.colors[role]).toUpperCase();

test("Nocturno define los colores de trabajo y figura en el catálogo del paquete",()=>{
 const palette=JSON.parse(readFileSync(new URL("../themes/ASEN-Nocturno.json",import.meta.url),"utf8"));
 const manifest=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
 assert.ok(manifest.pi.themes.includes("./themes/ASEN-Nocturno.json"));
 assert.ok(manifest.files.includes("themes/"));
 const theme=createAsenNocturnoTheme(fixture);
 assert.equal(theme.name,ASEN_NOCTURNO);
 assert.equal(theme.appearance,"dark");
 assert.equal(theme.getColorMode(),"truecolor");
 assert.equal(palette.vars[palette.export.pageBg],"#141820");
 assert.deepEqual(["customMessageBg","text","accent","success","warning","error"].map(
  role=>hex(theme,role as keyof Theme["colors"])),
  ["#1D2332","#E6EAF0","#A4CBFF","#A3D5B0","#F2CF9A","#F1AEB8"]);
});

test("se aplica por defecto en memoria a una fachada del tema Sistema",()=>{
 const surface=new Proxy({},{
  get:(_target,key)=>fixture[key as keyof typeof fixture]
 });
 const settings=Object.freeze({shellPath:"bash"});
 const applied:Theme[]=[];
 assert.equal(surface instanceof Theme,false);
 assert.equal(applyAsenNocturnoDefault(settings,surface,theme=>{
  applied.push(theme);return {success:true};
 }),true);
 assert.equal(applied.length,1);
 const obtained=applied[0];
 assert.ok(obtained instanceof Theme);
 assert.equal(obtained.name,ASEN_NOCTURNO);
 assert.deepEqual(settings,{shellPath:"bash"});
 assert.equal(applyAsenNocturnoDefault(settings,obtained,()=>{throw Error("No repetir");}),false);
});

test("se respeta la preferencia explícita, incluso Sistema, pares y temas ya activos",()=>{
 let calls=0;
 const apply=()=>{calls++;return {success:true};};
 for(const theme of ["system","dark","my-custom","light/dark",ASEN_NOCTURNO])
  assert.equal(applyAsenNocturnoDefault(Object.freeze({theme}),fixture,apply),false);
 assert.equal(applyAsenNocturnoDefault({}, {...fixture,name:"exterior"},apply),false);
 assert.equal(applyAsenNocturnoDefault(undefined,fixture,apply),false);
 assert.equal(applyAsenNocturnoDefault({},fixture,apply,["--use-theme","system"]),false);
 assert.equal(applyAsenNocturnoDefault({},fixture,apply,["--use-theme=system"]),false);
 assert.equal(calls,0);
});

test("si el anfitrión rechaza o falla, no se intenta cambiar el tema por nombre",()=>{
 let calls=0;
 assert.equal(applyAsenNocturnoDefault({},fixture,theme=>{
  calls++;assert.ok(theme instanceof Theme);return {success:false};
 }),false);
 assert.equal(calls,1);
});

test("contraste de estados y texto sobre superficies Nocturno",()=>{
 const theme=createAsenNocturnoTheme(fixture);
 const luminancia=(code:string)=>code.slice(1).match(/../g)!.map(s=>parseInt(s,16)/255)
  .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
  .reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i]!,0);
 for(const tone of [theme.colors.text,theme.colors.accent,theme.colors.success,
  theme.colors.warning,theme.colors.error,theme.colors.muted,theme.colors.dim,theme.colors.toolDiffAdded,theme.colors.toolDiffRemoved]){
  for(const back of [theme.colors.customMessageBg,theme.colors.selectedBg,theme.colors.userMessageBg]){
   const [a,b]=[luminancia(colorToHex(tone)),luminancia(colorToHex(back))].sort((x,y)=>y-x);
   assert.ok((a!+.05)/(b!+.05)>=4.5);
  }
 }
});


test("una invalidación de Pi 1.8 durante la reapertura restaura Nocturno una sola vez",async()=>{
 let theme:unknown=createAsenNocturnoTheme(fixture),settings:unknown={},current=true,attempts=0;
 const build=(reason:unknown="new",version="1.8.0",argv:string[]=[])=>prepareAsenNocturnoRebindRepair({
  reason,version,argv,isCurrent:()=>current,readTheme:()=>theme,readSettings:()=>settings,
  setTheme(next){attempts++;theme=next;return {success:true};},
 });
 const rebind=build();
 rebind();await Promise.resolve();
 assert.equal(attempts,0,"No repetir mientras siga aplicado");
 theme=fixture;
 rebind();rebind();await Promise.resolve();
 assert.equal(attempts,1);
 assert.equal((theme as Theme).name,ASEN_NOCTURNO);
 theme=fixture;
 rebind();await Promise.resolve();
 assert.equal(attempts,1,"No interferir con futuras previsualizaciones");
 for(const [reason,version,argv] of [["startup","1.8.0",[]],["new","1.6.0",[]],["resume","1.8.0",["--use-theme=system"]]] as const){
  theme=createAsenNocturnoTheme(fixture);
  const observe=build(reason,version,[...argv]);theme=fixture;observe();await Promise.resolve();
 }
 assert.equal(attempts,1);
 for(const guard of ["preferencia","sesión","otro tema"]){
  settings={};current=true;theme=createAsenNocturnoTheme(fixture);
  const observe=build("resume");theme=fixture;observe();
  if(guard==="preferencia")settings={theme:"system"};
  if(guard==="sesión")current=false;
  if(guard==="otro tema")theme={...fixture,name:"dark"};
  await Promise.resolve();
 }
 assert.equal(attempts,1,"Revalidar tema, preferencias y sesión justo antes de aplicar");
});

test("el mensaje humano tiene una superficie propia más oscura que la página Nocturno",()=>{
 const asset=JSON.parse(readFileSync(new URL("../themes/ASEN-Nocturno.json",import.meta.url),"utf8"));
 const theme=createAsenNocturnoTheme(fixture);
 const resolve=(role:string)=>asset.vars[role] as string;
 const channels=(value:string)=>value.slice(1).match(/../gu)!.map(x=>parseInt(x,16));
 const luminance=(value:string)=>channels(value).map(x=>{
  const c=x/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
 }).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i]!,0);
 const background=hex(theme,"userMessageBg");
 const page=resolve(asset.export.pageBg),body=hex(theme,"userMessageText");
 assert.ok(luminance(background)<=luminance(page)*.5,"La superficie humana reduce como mínimo a la mitad la luminancia lineal de la página");
 assert.ok(channels(background).every((channel,i)=>channels(page)[i]!-channel>=8),"No depender sólo de un cambio de matiz");
 assert.ok((luminance(body)+.05)/(luminance(background)+.05)>=7,"Texto claro de alto contraste");
 assert.notEqual(background,hex(theme,"customMessageBg"),"Avisos y salida de herramientas no son el mensaje humano");
 assert.notEqual(resolve(asset.export.infoBg),background,"La superficie exportada de información sigue separada del mensaje humano");
});


test("Grafito mantiene tres superficies distinguibles incluso en terminal de 256 colores",()=>{
 for(const mode of ["truecolor","256color"] as const){
  const palette=createAsenNocturnoTheme({getColorMode:()=>mode});
  const backgrounds=["userMessageBg","customMessageBg","selectedBg"].map(
   key=>palette.bg(key as "userMessageBg"|"customMessageBg"|"selectedBg","x"));
  assert.equal(new Set(backgrounds).size,3);
 }
});
