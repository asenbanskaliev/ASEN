import {isProxy} from "node:util/types";
export type ReviewLens="risk"|"resilience"|"readability"|"reliability";
export interface ReviewRiskInput{readonly riskId:string;readonly reason:string;readonly severity:"low"|"high";readonly lenses:readonly ReviewLens[];}
export interface ReviewPlan{readonly riskId:string;readonly reason:string;readonly severity:"low"|"high";readonly lenses:readonly ReviewLens[];readonly independentVerifier:boolean;readonly status:"planned";}
const lenses=new Set<ReviewLens>(["risk","resilience","readability","reliability"]);
function clean(value:unknown,label:string):string{
 if(typeof value!=="string"||!value||value!==value.trim()||value!==value.normalize("NFC")||/[\u0000-\u001f\u007f-\u009f]/u.test(value))throw new Error(`${label} is invalid`);
 return value;
}
/** Builds a proportional review plan; it never creates authority or runs a reviewer. */
export function planReviewRisk(input:ReviewRiskInput):ReviewPlan{
 if(typeof input!=="object"||input===null||isProxy(input)||Array.isArray(input)||Object.getPrototypeOf(input)!==Object.prototype)throw new Error("Review risk must be plain data");
 const own=(key:keyof ReviewRiskInput):unknown=>{const d=Object.getOwnPropertyDescriptor(input,key);if(!d?.enumerable||!("value" in d))throw Error("Review risk must be plain data");return d.value;};
 const riskId=clean(own("riskId"),"risk id"),reason=clean(own("reason"),"risk reason"),severity=own("severity"),raw=own("lenses");
 if(severity!=="low"&&severity!=="high")throw new Error("Review risk severity is invalid");
 if(!Array.isArray(raw)||isProxy(raw)||Object.getPrototypeOf(raw)!==Array.prototype||raw.length<1||raw.length>lenses.size||Reflect.ownKeys(raw).length!==raw.length+1)throw Error("Review lenses are invalid");
 const selected:ReviewLens[]=[];
 for(let i=0;i<raw.length;i++){const d=Object.getOwnPropertyDescriptor(raw,String(i));if(!d?.enumerable||!("value" in d)||!lenses.has(d.value)||selected.includes(d.value))throw Error("Review lenses are invalid");selected.push(d.value);}
 return Object.freeze({riskId,reason,severity,lenses:Object.freeze(selected),independentVerifier:severity==="high",status:"planned" as const});
}
