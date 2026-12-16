import assert from "node:assert/strict";
import test from "node:test";
import {
 applyBoundServiceTier,createServiceTierBinding,isFastModeRouteEligible,
} from "../src/runtime/lifecycle/fast-mode-route.js";

const route={provider:"openai",api:"openai-responses",baseUrl:"https://api.openai.com/v1",id:"gpt-6.2-sol"} as const;
const codex={provider:"openai-codex",api:"openai-codex-responses",baseUrl:"https://chatgpt.com/backend-api",id:"gpt-6-sol"} as const;

test("Fast se ofrece sólo para el modelo, proveedor, API y destino oficiales admitidos",()=>{
 assert.ok(isFastModeRouteEligible(route));
 assert.ok(isFastModeRouteEligible(codex));
 assert.ok(isFastModeRouteEligible({...route,baseUrl:route.baseUrl+"/"}));
 for(const candidate of [undefined,{...route,provider:"nvidia"},{...route,api:"openai-completions"},
  {...route,baseUrl:"https://localhost/v1"},{...route,baseUrl:"https://api.openai.com.ejemplo/v1"},
  {...route,baseUrl:route.baseUrl+"?custom=1"},{...route,baseUrl:"https://otro@api.openai.com/v1"},
  {...route,baseUrl:"https://api.openai.com/admin"},{...route,id:"modelo-desconocido"}]){
  assert.equal(isFastModeRouteEligible(candidate),false);
  assert.equal(createServiceTierBinding(candidate,"fast"),undefined);
 }
});

test("Fast es explícito y no se transfiere después de cambiar de modelo o proveedor",()=>{
 assert.equal(createServiceTierBinding(route,undefined),undefined);
 const binding=createServiceTierBinding(route,"fast");
 assert.ok(binding);
 const input={model:route.id,reasoning:{effort:"high"},stream:true};
 assert.deepEqual(applyBoundServiceTier(input,binding,route),{...input,service_tier:"priority"});
 assert.equal(Object.hasOwn(input,"service_tier"),false);
 assert.equal(applyBoundServiceTier({...input,model:"gpt-6.2-astra"},binding,route),undefined);
 assert.equal(applyBoundServiceTier(input,binding,{...route,id:"gpt-6.2-astra"}),undefined);
 assert.equal(applyBoundServiceTier(input,binding,{...route,baseUrl:"https://otro/v1"}),undefined);
 assert.equal(applyBoundServiceTier(input,binding,codex),undefined);
});

test("El estándar explícito sólo limpia prioridad en la ruta exacta; los perfiles antiguos son neutros",()=>{
 const input={model:route.id,service_tier:"priority",reasoning:{effort:"low"}};
 const standard=createServiceTierBinding(route,"standard");
 assert.equal(applyBoundServiceTier(input,standard,route)?.service_tier,"default");
 assert.equal(applyBoundServiceTier(input,undefined,route),undefined);
 assert.equal(applyBoundServiceTier(null,standard,route),undefined);
 assert.equal(applyBoundServiceTier(Object.assign(new Date(),{model:route.id}),standard,route),undefined);
});
