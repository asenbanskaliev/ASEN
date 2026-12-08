/** Medición reproducible de openWorkspaceReview: 5 aperturas con vista propia.
 * Uso: node --import tsx scripts/bench-open-workspace-review.mts
 * No usa tmpdir() compartido: cada corrida vive bajo .local-evidence/bench. */
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {openWorkspaceReview,closeWorkspaceReview} from "../src/review/workspace-review-session.js";

const base=resolve(".local-evidence/bench");
mkdirSync(base,{recursive:true});
const run=realpathSync(mkdtempSync(join(base,"run-")));
const repo=join(run,"repo"),views=join(run,"views");
mkdirSync(repo);mkdirSync(views);
const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
git("init","-q");
git("config","user.name","ASEN bench");
git("config","user.email","bench@example.invalid");
for(const file of ["a.txt","b.txt","c.txt"])writeFileSync(join(repo,file),file+"\n");
git("add","-A");git("commit","-qm","base");
writeFileSync(join(repo,"b.txt"),"b changed\n");
const risk={riskId:"bench-open",reason:"Medir el coste de apertura de revisión",severity:"high",lenses:["risk","reliability"]} as const;
const samples:number[]=[],leftovers:string[]=[];
try{
 for(let index=0;index<5;index+=1){
  const viewParent=join(views,"v"+index);
  mkdirSync(viewParent);
  const started=performance.now();
  const review=openWorkspaceReview({repositoryRoot:repo,intendedUntracked:[],sessionId:"bench-"+index,reviewerId:"bench/reviewer",viewParent,risk});
  samples.push(performance.now()-started);
  try{closeWorkspaceReview(review);}catch{}
  for(const name of readdirSync(viewParent))if(name.startsWith("asen-review-view-"))leftovers.push(join(viewParent,name));
 }
}finally{
 const sorted=[...samples].sort((a,b)=>a-b);
 const median=sorted.length%2?sorted[(sorted.length-1)/2]!:(sorted[sorted.length/2-1]!+sorted[sorted.length/2]!)/2;
 process.stdout.write(JSON.stringify({opens:samples.map(ms=>Math.round(ms)),min:Math.round(Math.min(...samples)),max:Math.round(Math.max(...samples)),median:Math.round(median),leftovers:leftovers.length,runDir:run},null,2)+"\n");
 if(leftovers.length===0)rmSync(run,{recursive:true,force:true});
}
