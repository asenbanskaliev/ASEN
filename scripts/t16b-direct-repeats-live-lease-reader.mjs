// Public GitHub control-plane reader only; never used in a credential-bearing stage.
import {createHash} from "node:crypto";
import {get} from "node:https";
import {constants,closeSync,fsyncSync,lstatSync,openSync,writeSync} from "node:fs";
import {join} from "node:path";
import {DIRECT_ROUTE} from "./t16b-direct-repeats-live-scope.mjs";
const REPO="/repos/"+DIRECT_ROUTE.repository;
const REF=DIRECT_ROUTE.leaseOrigin;
const HOST="api.github.com";
const SHA=/^[a-f0-9]{40}$/u;
const check=x=>{if(!x)throw Error("T16_LEASE_SNAPSHOT_UNAVAILABLE");};
function once(path){
 return new Promise((ok,fail)=>{
   let req,done=false;
   const finish=(error,value)=>{
     if(done)return;
     done=true;clearTimeout(timer);
     error?fail(Error("T16_LEASE_SNAPSHOT_UNAVAILABLE")):ok(value);
   };
   const timer=setTimeout(()=>{req?.destroy();finish(true);},8000);
   try{
     req=get({hostname:HOST,port:443,servername:HOST,protocol:"https:",path,
       minVersion:"TLSv1.2",rejectUnauthorized:true,maxHeaderSize:8192,agent:false,
       headers:{"User-Agent":"ASEN-T16-controlled-lease-reader","Accept":"application/vnd.github+json",
         "Accept-Encoding":"identity","X-GitHub-Api-Version":"2022-11-28","Connection":"close"}},res=>{
       if(res.statusCode!==200){res.destroy();finish(true);return;}
       const chunks=[];let total=0;
       res.on("data",chunk=>{
         total+=chunk.length;
         if(total>32768){res.destroy();finish(true);return;}
         chunks.push(chunk);
       });
       res.on("error",()=>finish(true));
       res.on("aborted",()=>finish(true));
       res.on("end",()=>{
         try{check(res.complete);finish(false,JSON.parse(Buffer.concat(chunks,total).toString("utf8")));}
         catch{finish(true);}
       });
     });
     req.on("error",()=>finish(true));
   }catch{req?.destroy();finish(true);}
 });
}
function decoded(x,name){
 check(x&&x.path===name&&x.type==="file"&&x.encoding==="base64"&&typeof x.content==="string"&&
   Number.isInteger(x.size)&&x.size>0&&x.size<=4096&&typeof x.sha==="string"&&SHA.test(x.sha));
 const compact=x.content.replace(/\n/gu,"");
 const body=Buffer.from(compact,"base64");
 check(body.length===x.size&&body.toString("base64")===compact);
 const actual=createHash("sha1").update("blob "+body.length+"\0").update(body).digest("hex");
 check(actual===x.sha);
 return body;
}
function persist(dir,name,body){
 const fd=openSync(join(dir,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{check(writeSync(fd,body)===body.length);fsyncSync(fd);}finally{closeSync(fd);}
}
async function readOnce(dir){
 const st=lstatSync(dir);
 check(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 const ref=await once(REPO+"/git/ref/"+REF.slice("refs/".length));
 check(ref?.ref===REF&&ref.object?.type==="commit"&&SHA.test(ref.object?.sha??""));
 const commit=ref.object.sha;
 const names=["lease.json","lease-signature.json"];
 const data=await Promise.all(names.map(async n=>decoded(await once(REPO+"/contents/"+n+"?ref="+commit),n)));
 names.forEach((n,i)=>persist(dir,n,data[i]));
 const d=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
 return {schema:"asen.t16b.lease-snapshot/v1",leaseOrigin:REF,commit};
}
try{
 if(process.argv[2]==="probe-inert"){
   console.log(JSON.stringify({schema:"asen.t16b.lease-snapshot-candidate/v1",leaseOrigin:REF,lookupsMade:0}));
 }else if(process.argv[2]==="read-once"){
   console.log(JSON.stringify(await readOnce(process.argv[3])));
 }else{throw Error("T16_LEASE_SNAPSHOT_UNAVAILABLE");}
}catch{console.error("T16_LEASE_SNAPSHOT_UNAVAILABLE");process.exitCode=1;}
