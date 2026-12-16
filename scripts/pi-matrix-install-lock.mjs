import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";

const pi="@earendil-works/pi-coding-agent";
const piPath="node_modules/"+pi;
const parent=key=>key.includes("/node_modules/")?key.slice(0,key.lastIndexOf("/node_modules/")):"";
const npmOrigin="https://registry.npmjs.org/";

// Conserva la ubicación física, tarball e integridad del cierre de dependencias de Pi.
export function projectPiMatrixHostLock(source,manifest,version,integrity){
 assert.equal(source.lockfileVersion,3);
 assert.equal(source.packages[piPath]?.version,version,"El lock no corresponde a la versión Pi solicitada");
 assert.equal(manifest.name,"asen");
 assert.ok(!Object.keys(manifest.dependencies??{}).length&&!Object.keys(manifest.optionalDependencies??{}).length&&
  JSON.stringify(Object.keys(manifest.peerDependencies??{}))===JSON.stringify([pi]),
  "El paquete ASEN cambió sus dependencias de runtime; revisar la proyección");
 assert.match(integrity,/^sha512-[A-Za-z0-9+/]{86}==$/u);
 const packages=source.packages,selected=new Set();
 const resolveDependency=(from,name,peer=false)=>{
  for(let base=peer?parent(from):from;;base=parent(base)){
   const key=(base?base+"/":"")+"node_modules/"+name;
   if(Object.hasOwn(packages,key))return key;
   if(!base)return undefined;
  }
 };
 function visit(key){
  if(selected.has(key))return;
  const entry=packages[key];
  assert.ok(entry&&!entry.link&&typeof entry.resolved==="string"&&entry.resolved.startsWith(npmOrigin)&&
   typeof entry.integrity==="string"&&/^sha512-[A-Za-z0-9+/]{86}==$/u.test(entry.integrity),
   "Dependencia Pi sin tarball npm e integridad fijados: "+key);
  selected.add(key);
  for(const name of Object.keys({...entry.dependencies,...entry.optionalDependencies})){
   const target=resolveDependency(key,name);
   if(target)visit(target);
   else assert.ok(Object.hasOwn(entry.optionalDependencies??{},name),"Dependencia Pi ausente: "+key+" -> "+name);
  }
  for(const name of Object.keys(entry.peerDependencies??{})){
   const target=resolveDependency(key,name,true);
   if(target)visit(target);
   else assert.ok(entry.peerDependenciesMeta?.[name]?.optional,"Peer Pi ausente: "+key+" -> "+name);
  }
 }
 visit(piPath);
 const name="asen-pi-matrix-host",hostVersion="0.0.0",local="file:asen-candidate.tgz";
 const dependencies={[pi]:version,asen:local};
 const pkg={name,version:hostVersion,private:true,dependencies,overrides:manifest.overrides};
 const lock={name,version:hostVersion,lockfileVersion:3,requires:true,packages:{
  "":{name,version:hostVersion,dependencies},
  "node_modules/asen":{version:manifest.version,resolved:local,integrity,bin:manifest.bin,
   engines:manifest.engines,peerDependencies:manifest.peerDependencies}
 }};
 for(const key of [...selected].sort()){
  const {dev,devOptional,...entry}=packages[key]; // el grafo se instala ahora como runtime
  lock.packages[key]=entry;
 }
 return {pkg,lock};
}

export function prepareLockedPiMatrixHost(host,artifact,manifest,version){
 const baseline=JSON.parse(readFileSync(new URL("../package-lock.json",import.meta.url),"utf8"));
 // Dos snapshots de infraestructura; no cambian el runtime de producción.
 // El lock histórico (4bbda023f66f965cf8ed908a846af7f8f7fbcbb2) fija Pi 1.2.0.
 const file=version==="1.2.0"||version==="1.8.0"?
  new URL("../registry/parity/pi-matrix/pi-"+version+".package-lock.json",import.meta.url):null;
 const source=file?JSON.parse(readFileSync(file,"utf8")):baseline.packages[piPath]?.version===version?baseline:null;
 // Los extras son ensayos optativos distintos de las anclas documentadas.
 if(!source){
  const anchors=[manifest.peerDependencies[pi].slice(2),manifest.devDependencies[pi].slice(1)];
  assert.ok(!anchors.includes(version),"Falta un lock exacto para el ancla Pi "+version);
  return false;
 }
 const bytes=readFileSync(artifact);
 const integrity="sha512-"+createHash("sha512").update(bytes).digest("base64");
 const {pkg,lock}=projectPiMatrixHostLock(source,manifest,version,integrity);
 writeFileSync(join(host,"asen-candidate.tgz"),bytes);
 writeFileSync(join(host,"package.json"),JSON.stringify(pkg));
 writeFileSync(join(host,"package-lock.json"),JSON.stringify(lock));
 return true;
}
