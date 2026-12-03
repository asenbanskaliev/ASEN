// Narrow release contract for the keyless trustee. Only the trusted host writes
// this file to its read-only mount after fsyncing the independent slot receipt.
import assert from "node:assert/strict";
import {isHashOnlyFinalResult} from "./t16-investigation-fixture-protocol.mjs";
import {sha} from "./t16-investigation-pipe-contract.mjs";
const hex=/^[a-f0-9]{64}$/u;
const pack=value=>Buffer.from(JSON.stringify(value)+"\n");
export function packTrustedRelease(result,witness){
 const {receipt,projection}=result;
 assert.equal(receipt.artifactId,witness.artifactId);
 assert.equal(receipt.slot,witness.slot);
 assert.equal(receipt.runId,witness.runId);
 assert.equal(receipt.workflowSha,witness.workflowSha);
 assert.ok(hex.test(witness.readySha256)&&hex.test(witness.archiveSha256)&&hex.test(receipt.reservationSha256));
 const terminal=receipt.state==="verified"&&isHashOnlyFinalResult(receipt.result);
 if(terminal)assert.ok(receipt.status===200&&receipt.projectionSha256===null&&projection===null);
 const formatFailed=terminal&&receipt.result==="answer-format-invalid";
 if(formatFailed){assert.match(receipt.slot,/^(?:asen|reference)-3$/u);assert.equal(receipt.answerScore,false);assert.ok(hex.test(receipt.answerSha256));}
 const ready=receipt.state==="verified"&&!terminal;
 assert.ok(ready===Buffer.isBuffer(projection));
 if(ready)assert.ok(projection.length>0&&projection.length<=16384&&sha(projection)===receipt.projectionSha256);
 return pack({schema:"asen.t16.trustee.projection-release/v1",runId:witness.runId,workflowSha:witness.workflowSha,
  slot:witness.slot,readySha256:witness.readySha256,artifactId:witness.artifactId,archiveSha256:witness.archiveSha256,
  attemptSha256:receipt.reservationSha256,publicBodySha256:receipt.publicBodySha256,
  mode:receipt.mode,state:formatFailed?"verified-format-failure":terminal?"verified-terminal":receipt.state,projectionSha256:ready?receipt.projectionSha256:null,body:ready?projection.toString("base64"):null});
}
export function admitTrustedRelease(bytes,witness,publicBodySha256,mode){
 assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=24576&&hex.test(publicBodySha256));
 const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 assert.ok(bytes.equals(pack(value))&&hex.test(value.attemptSha256)&&["verified","verified-terminal","verified-format-failure","unknown","not-started"].includes(value.state));
 const {schema,runId,workflowSha,slot,readySha256,artifactId,archiveSha256,attemptSha256:ignored,
  publicBodySha256:bodySha,mode:actualMode,state,projectionSha256,body}=value;
 assert.deepEqual(Object.keys(value).sort(),["schema","runId","workflowSha","slot","readySha256","artifactId","archiveSha256",
  "attemptSha256","publicBodySha256","mode","state","projectionSha256","body"].sort());
 assert.equal(schema,"asen.t16.trustee.projection-release/v1");
 assert.deepEqual({runId,workflowSha,slot,readySha256,artifactId,archiveSha256},
   {runId:witness.runId,workflowSha:witness.workflowSha,slot:witness.slot,readySha256:witness.readySha256,
    artifactId:witness.artifactId,archiveSha256:witness.archiveSha256});
 assert.equal(bodySha,publicBodySha256);assert.equal(actualMode,mode);
 if(state!=="verified"){assert.equal(projectionSha256,null);assert.equal(body,null);if(state==="verified-format-failure"){assert.match(slot,/^(?:asen|reference)-3$/u);return state;}return null;}
 assert.ok(hex.test(projectionSha256)&&typeof body==="string");
 const projection=Buffer.from(body,"base64");
 assert.ok(projection.length>0&&projection.length<=16384&&projection.toString("base64")===body&&sha(projection)===projectionSha256);
 return projection;
}

import {constants,fsyncSync,closeSync,openSync,fchmodSync,writeFileSync,lstatSync,linkSync,unlinkSync} from "node:fs";
import {join} from "node:path";
export function publishTrustedRelease(root,slot,bytes){
 const st=lstatSync(root);
 assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o022)===0);
 const target=join(root,slot+".release"),tmp=target+".pending";
 const fd=openSync(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o644);
 try{writeFileSync(fd,bytes);fchmodSync(fd,0o644);fsyncSync(fd);}finally{closeSync(fd);}
 linkSync(tmp,target); // atomic no-clobber publication to the worker's read-only mount
 unlinkSync(tmp);
 const d=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
}
