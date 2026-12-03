import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {SH,TREE,LANE,CAP,PROMPT_CAP,COMPLETION_CAP} from "../native-delegated-pi-bridge.mjs";
import {MANIFEST,manifestDigest,t17FixtureSignedBody} from "../t17-synthetic-conjunction.mjs";
const dir=mkdtempSync(join(tmpdir(),"t17-conj-stdio-"));
const executable=file=>fileURLToPath(new URL(file,import.meta.url));
try{
 const signedFile=join(dir,"signed"),pub=join(dir,"pub"),custody=join(dir,"custody"),handoff=join(dir,"handoff");
 for(const d of [custody,join(dir,"ordinals")])mkdirSync(d,{mode:0o700});
 const observed={repository:"asenbanskaliev/ASEN",ref:"refs/heads/feat/asen-equipo-e-conjunction-proof",
  workflowPath:".github/workflows/t17-delegated-fixture.no-provider.yml",workflowSha:"f".repeat(40),
  workflowId:"800",runId:"900",jobId:"901",attempt:"1",runNumber:"4",candidateSha:SH,tree:TREE};
 const {publicKey,privateKey}=generateKeyPairSync("ed25519"); // ephemeral test key only
 const now=Date.now();
 const payload={schema:"asen.e.t17-synthetic-conjunction/v1",purpose:"provider-free-e-test-fixture-only",lane:LANE,
  grant:"a".repeat(64),nonce:"b".repeat(64),...observed,manifestDigest,maxOrdinals:CAP,issuedAt:now-50,expiresAt:now+60000};
 const signed={payload,signature:sign(null,t17FixtureSignedBody(payload),privateKey).toString("base64")};
 writeFileSync(pub,publicKey.export({format:"pem",type:"spki"}),{mode:0o444});
 writeFileSync(signedFile,JSON.stringify({observed,signed}),{mode:0o444});
 const prepare=()=>spawnSync(process.execPath,[executable("./prepare-t17-synthetic-handoff.mjs"),signedFile,pub,custody,handoff],
  {encoding:"utf8",timeout:5000,env:{PATH:"/usr/bin:/bin"}});
 assert.equal(prepare().status,0);
 assert.equal(prepare().status,1);
 const {binding}=JSON.parse(readFileSync(handoff,"utf8"));
 const input=MANIFEST.map(([ordinal,role,phase,model])=>JSON.stringify({...binding,ordinal,role,phase,model,caps:{maxRequests:CAP,promptTokens:PROMPT_CAP,completionTokens:COMPLETION_CAP}})).join("\n")+"\n";
 const run=()=>spawnSync(process.execPath,[executable("./t17-ipc-mock-broker.mjs"),handoff],
  {input,encoding:"utf8",timeout:5000,env:{PATH:"/usr/bin:/bin",HOME:dir,T17_BROKER_FIXTURE_CANARY:"BROKER_CANARY_ONLY"}});
 const first=run();assert.equal(first.status,0);
 assert.equal(first.stdout.trim().split("\n").length,6);
 assert.equal(readdirSync(join(dir,"ordinals")).length,6);
 const replay=run();assert.equal(replay.status,1);assert.equal(replay.stdout,"");
 console.log("T17 stitched grant→broker stdio: 6 mock turns; grant replay and broker restart denied; no provider.");
}finally{rmSync(dir,{recursive:true,force:true});}

