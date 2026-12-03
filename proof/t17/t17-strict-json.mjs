export function parseStrictJson(raw){
 let i=0;
 const stop=()=>{throw Error("T17_STRICT_JSON");};
 const ws=()=>{while(i<raw.length&&/[\x20\t\r\n]/u.test(raw[i]))i++;};
 function string(){
  if(raw[i++]!=='"')stop();
  const start=i-1;
  for(;i<raw.length;){
   const c=raw[i++];
   if(c==='"')return JSON.parse(raw.slice(start,i));
   if(c==='\\')i++;
  }
  stop();
 }
 function value(depth){
  if(depth>32)stop();ws();
  if(raw[i]==='"'){string();return;}
  if(raw[i]==='{'){
   i++;ws();if(raw[i]==='}'){i++;return;}
   const seen=new Set();
   for(;;){
    ws();const k=string();if(seen.has(k))stop();seen.add(k);
    ws();if(raw[i++]!==':')stop();value(depth+1);ws();
    const c=raw[i++];if(c==='}')return;if(c!==',')stop();
   }
  }
  if(raw[i]==='['){
   i++;ws();if(raw[i]===']'){i++;return;}
   for(;;){value(depth+1);ws();const c=raw[i++];if(c===']')return;if(c!==',')stop();}
  }
  const m=/^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/u.exec(raw.slice(i));
  if(!m)stop();i+=m[0].length;
 }
 value(0);ws();if(i!==raw.length)stop();
 return JSON.parse(raw);
}
