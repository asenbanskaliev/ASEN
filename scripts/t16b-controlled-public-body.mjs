// Only provider-facing content admitted by the new T16b controlled comparison.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL} from "./t16-direct-http-json.mjs";

export const PUBLIC_SYSTEM="You are a calculator. Reply with the result as decimal digits only.";
export const PUBLIC_USER="Calcula 17 + 26. Responde solo con el número. No uses herramientas ni modifiques archivos.";
export const PUBLIC_BODY_BYTES=379;
export const PUBLIC_BODY_SHA="8ba9ef2200e093437795246f0f98064fa40f8c9989cf5e8a558f64e126a6589c";
const canonical=JSON.stringify({model:MODEL,messages:[
 {role:"system",content:PUBLIC_SYSTEM},{role:"user",content:PUBLIC_USER}
],stream:false,temperature:0.1,max_tokens:128,chat_template_kwargs:{enable_thinking:false}});
export function t16bPublicBytes(){
 const bytes=Buffer.from(canonical);
 assert.equal(bytes.length,PUBLIC_BODY_BYTES);
 assert.equal(createHash("sha256").update(bytes).digest("hex"),PUBLIC_BODY_SHA);
 return bytes;
}
