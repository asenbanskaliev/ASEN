import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {Theme} from "@earendil-works/pi-coding-agent";
import {colorToHex} from "@earendil-works/pi-tui";
import {ASEN_NOCTURNO,applyAsenNocturnoDefault,createAsenNocturnoTheme} from "../src/runtime/ui/nocturno-theme.js";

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
 assert.equal(palette.vars[palette.export.pageBg],"#10131A");
 assert.deepEqual(["customMessageBg","text","accent","success","warning","error"].map(
  role=>hex(theme,role as keyof Theme["colors"])),
  ["#171C28","#D6DEED","#A9B8FF","#99D9B8","#F5CA88","#F0A3AE"]);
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
  theme.colors.warning,theme.colors.error,theme.colors.muted]){
  for(const back of [theme.colors.customMessageBg,theme.colors.selectedBg]){
   const [a,b]=[luminancia(colorToHex(tone)),luminancia(colorToHex(back))].sort((x,y)=>y-x);
   assert.ok((a!+.05)/(b!+.05)>=4.5);
  }
 }
});

