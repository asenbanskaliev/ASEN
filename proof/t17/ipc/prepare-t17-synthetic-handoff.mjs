// All files are a root-owned offline handoff from reviewed public GitHub facts.
import {constants as fs,closeSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync} from "node:fs";
import {isAbsolute} from "node:path";
import {consumeSyntheticGrant,readTombstone} from "../t17-synthetic-conjunction.mjs";
const deny=ok=>{if(!ok)throw Error("T17_SYNTHETIC_OFFLINE_HANDOFF_BLOCKED");};
function from(file){
 deny(typeof file==="string"&&isAbsolute(file));const st=lstatSync(file);
 deny(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o022)===0&&st.size>0&&st.size<=16384);
 return readFileSync(file,"utf8");
}
try{
 const [sealFile,pubFile,custody,out]=process.argv.slice(2);
 deny(isAbsolute(custody)&&isAbsolute(out));
 const seal=JSON.parse(from(sealFile));
 deny(Object.keys(seal).sort().join(",")==="observed,signed");
 const spec={...seal,publicKeyPem:from(pubFile),custody};
 const binding=consumeSyntheticGrant(spec);
 const leaseSeal=readTombstone({...spec,binding});
 const data=Buffer.from(JSON.stringify({binding,leaseSeal})+"\n");
 const fd=openSync(out,fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o444);
 try{deny(writeSync(fd,data,0,data.length)===data.length);fsyncSync(fd);}finally{closeSync(fd);}
}catch{console.error("T17_SYNTHETIC_OFFLINE_HANDOFF_BLOCKED");process.exitCode=1;}

