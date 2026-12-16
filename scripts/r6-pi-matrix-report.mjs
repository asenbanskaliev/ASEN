import assert from "node:assert/strict";
import {readdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {PI_VERSION,MODES,SYSTEMS} from "./r6-provider-relay.mjs";
import {admitCell} from "./r6-pi-modes.mjs";

export function summarizeMatrix(candidateSha,receipts){
 assert.match(candidateSha,/^[0-9a-f]{40}$/u);
 const ids=new Set(),platforms=new Set();
 const ready=Array.isArray(receipts)&&receipts.length===3&&receipts.every(r=>{
  if(r?.schema!=="asen.r6-pi-platform/v1"||r.candidateSha!==candidateSha||r.piVersion!==PI_VERSION||
   r.syntheticOnly!==true||r.realProviderRequests!==0||r.globalFull!==false||!SYSTEMS.includes(r.platform)||
   platforms.has(r.platform)||!Array.isArray(r.results)||r.results.length!==4)return false;
  platforms.add(r.platform);
  const artifact=r.results[0]?.artifactSha256;
  if(!/^[a-f0-9]{64}$/u.test(artifact??""))return false;
  return r.results.every(c=>{
   const id=c?.platform+"-"+c?.mode;
   if(c?.platform!==r.platform||c.candidateSha!==candidateSha||!MODES.includes(c.mode)||ids.has(id)||
    c.artifactSha256!==artifact||c.simulated!==true||c.realProviderRequests!==0||c.globalFull!==false||
    c.result!=="PASS"||!admitCell(c))return false;
   ids.add(id);return true;
  });
 });
 return {schema:"asen.r6-pi-matrix-simulated/v1",candidateSha,piVersion:PI_VERSION,
  cellsObserved:ids.size,requiredCells:12,syntheticOnly:true,realProviderRequests:0,providerAccepted:false,globalFull:false,
  status:ready&&ids.size===12?"PASS":"INCOMPLETE"};
}
function main(){
 const [root,out]=process.argv.slice(2);
 assert.ok(root&&out);
 const receipts=[];
 for(const entry of readdirSync(root,{withFileTypes:true})){
  if(!entry.isDirectory())continue;
  const path=join(root,entry.name,"r6-evidence.json");
  try{receipts.push(JSON.parse(readFileSync(path,"utf8")));}catch{/* Falta el recibo de una plataforma. */}
 }
 const result=summarizeMatrix(process.env.ASEN_EXPECTED_SHA,receipts);
 writeFileSync(out,JSON.stringify(result,null,2)+"\n");console.log(JSON.stringify(result));
 assert.equal(result.status,"PASS");
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{main();}catch{console.error("R6: matriz simulada incompleta.");process.exitCode=1;}
}
