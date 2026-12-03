export const ROLE_WINDOW_NS=6_000_000_000n;
const deny=v=>{if(!v)throw Error("T17_SIGNED_OR_ROLE_DEADLINE_UNAVAILABLE");};
export function remainingNs(c,{mono=()=>process.hrtime.bigint(),wall=Date.now}={}){
 deny(c&&Number.isSafeInteger(c.wallExpiryMs)&&["anchorMonoNs","monotonicExpiryNs"].every(k=>typeof c[k]==="string"&&/^[0-9]{1,24}$/u.test(c[k])));
 const a=BigInt(c.anchorMonoNs),m=BigInt(c.monotonicExpiryNs),n=mono(),clock=wall();
 deny(Number.isSafeInteger(clock)&&a<=n&&m>a&&m-a<=120_000_000_000n);
 const rel=m-n,wr=BigInt(c.wallExpiryMs-clock)*1_000_000n;
 const r=rel<wr?rel:wr;
 deny(r>0n);return r;
}
export function newRoleDeadline(c,clocks={}){
 const now=clocks.mono??(()=>process.hrtime.bigint());
 const n=now(),remaining=remainingNs(c,clocks);
 return n+(remaining<ROLE_WINDOW_NS?remaining:ROLE_WINDOW_NS);
}
export function ensureRoleDeadline(c,deadline,clocks={}){
 const now=clocks.mono??(()=>process.hrtime.bigint());
 deny(typeof deadline==="bigint"&&deadline>now());
 return remainingNs(c,clocks);
}

