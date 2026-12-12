import type {MemoryItem} from "./types.js";
import {redactSecrets,stripPrivateTags} from "../security/redact.js";

const credential=/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/-]{16,}|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[A-Z0-9]{16})\b|\b(?:api[_ -]?key|password|client[_ -]?secret|access[_ -]?token)\s*(?:["']\s*)?[:=]\s*["']?[^\s,;"']{8,}/iu;
const hidingControls=/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu;
const quotedAssignment=/["'](?:api[_ -]?key|password|client[_ -]?secret|access[_ -]?token)["']\s*:\s*["'][^"'\r\n]/iu;

/** Verifica tanto lo persistido como las formas posibles tras limpiar controles. */
function anyMemoryForm(value:string,unsafe:(text:string)=>boolean):boolean{
 if(unsafe(value))return true;
 const collapsed=value.replace(hidingControls,"");
 return collapsed!==value&&(unsafe(collapsed)||unsafe(value.replace(hidingControls," ")));
}
export function likelyMemoryCredential(value:string):boolean{
 return anyMemoryForm(value,text=>credential.test(text)||quotedAssignment.test(text));
}
export function hasPrivateMemoryText(value:string):boolean{
 return anyMemoryForm(value,text=>credential.test(text)||quotedAssignment.test(text)||
  redactSecrets(stripPrivateTags(text))!==text||/<\/?private>/iu.test(text));
}

export function isSafeProjectMemory(item:MemoryItem):boolean{
 return !hasPrivateMemoryText([item.title,item.topic,item.topicKey,item.content].filter(Boolean).join("\n"));
}
