import {createHash} from "node:crypto";
import {canonicalT17ProviderBodyForOrdinal} from "./t17-provider-sse.mjs";
import {parseStrictJson} from "./t17-strict-json.mjs";
export const INPUT_CONTRACT="EXACT_JSON_BYTES_AND_MEASURED_PROVIDER_INPUT_CUTOFF_V3";
export const ROUTE_POLICY="NVIDIA_FIRST_PARTY_FREE_PROTOTYPE_ONLY_NO_FALLBACK";
export const WIRE_CAPS=Object.freeze([
 [749,"ef8372072c57ffa24f7b2dc5bf6070adcf50208c1e699335a1f0b5fbf80b5aa9"],
 [260,"b20ce7df91fabe5e6889392e00c491e24b579413bba321baa28625b3209c09de"],
 [749,"bffffb5a27e3e98f7855c3c84352465868f2433a62121aef30da96d92fdecc64"],
 [260,"c6cef7a43f900065590e8538b580aa3c5d2cd15002bb32fddf8a5748886fa192"],
 [343,"a5deab0d2c9f418b073f5cb60817d9380bc249a8b5a63ded608a4591848207a6"],
 [302,"96ec5fa9dc2d98fd5ecc0cca716dc9252ecb610993b3bb777db0e6ea1222e73d"],
].map(x=>Object.freeze(x)));
export const PUBLIC_PROTOTYPES=Object.freeze([
 "https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b",
 "https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
 "https://build.nvidia.com/stepfun-ai/step-5-preview"
]);
const hash=x=>createHash("sha256").update(x).digest("hex");
export const PUBLIC_CATALOG_SCOPE_DIGEST=hash(JSON.stringify([ROUTE_POLICY,PUBLIC_PROTOTYPES]));
export const WIRE_DIGEST=hash(JSON.stringify(WIRE_CAPS));
export function requireExactWire(ordinal,body){
 const cap=WIRE_CAPS[ordinal-1];
 if(!Number.isInteger(ordinal)||!cap||typeof body!=="string"||Buffer.byteLength(body)!==cap[0]||
    hash(body)!==cap[1]||parseStrictJson(body).max_tokens!==192)throw Error("T17_EXACT_WIRE_BLOCKED");
 return body;
}
export function checkFixtureWire(){
 for(let n=1;n<=6;n++)requireExactWire(n,canonicalT17ProviderBodyForOrdinal(n));
}
export function requirePublicPrototypeRoster(){
 checkFixtureWire();
 // Scope digest, not a SKU receipt or account eligibility result. External E
 // independently refreshes the same public catalog scope before signing.
}
if(process.argv[2]==="preflight"){
 try{requirePublicPrototypeRoster();}
 catch{console.error("T17_PUBLIC_PROTOTYPE_WIRE_BLOCKED");process.exitCode=1;}
}
