// Fixture-only integration: no socket, real authorization, or provider advance.
import {createHash} from "node:crypto";
import {constants,closeSync,fsyncSync,lstatSync,openSync,writeSync} from "node:fs";
import {isAbsolute,join} from "node:path";
import {makeT16DirectHttpDecoder} from "./t16-direct-http-json.mjs";

const decode = makeT16DirectHttpDecoder("fixture");
const sha = x => createHash("sha256").update(x).digest("hex");
export function makeT16FixtureEdge(root, reply) {
  if(typeof root!=="string"||!isAbsolute(root)||typeof reply!=="function") throw Error("T16_FIXTURE_CONFIG");
  const st=lstatSync(root);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)!==0) throw Error("T16_FIXTURE_DIR");
  const dir=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  const rootFd="/proc/self/fd/"+dir;
  return Object.freeze({
    async direct(arm, requestSha256) {
      if(!["asen","gentle"].includes(arm)||typeof requestSha256!=="string"||!/^[a-f0-9]{64}$/.test(requestSha256)) throw Error("T16_FIXTURE_SCOPE");
      function persist(filename, value) {
        const bytes=Buffer.from(JSON.stringify(value)+"\n");
        const fd=openSync(join(rootFd,filename),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
        try {
          if(writeSync(fd,bytes,0,bytes.length)!==bytes.length) throw Error("T16_FIXTURE_SHORT_WRITE");
          fsyncSync(fd);
        } finally { closeSync(fd); }
        fsyncSync(dir);
      }
      const ticket={schema:"asen.t16.fixture-ticket/v1",arm,requestSha256,attempt:1,fixture:true};
      persist(arm+".reserved",ticket);
      let result;
      try { result=decode(await reply(Object.freeze(ticket))); } catch { result=decode({}); }
      persist(arm+".outcome",{schema:"asen.t16.fixture-outcome/v1",arm,ticketSha256:sha(JSON.stringify(ticket)),
        classification:result.outcome,receipt:result.receipt});
      return result;
    },
    close() { closeSync(dir); },
  });
}
