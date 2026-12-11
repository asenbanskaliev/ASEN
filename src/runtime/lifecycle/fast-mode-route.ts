import {
 applyServiceTier,isFastModeEligible,isServiceTier,type ServiceTier,
} from "./fast-mode-policy.js";

export interface FastModelRoute{
 readonly id:string;
 readonly provider:string;
 readonly api:string;
 readonly baseUrl:string;
}

export interface ServiceTierBinding{
 readonly route:FastModelRoute;
 readonly tier:ServiceTier;
}

const OPENAI_API="https://api.openai.com/v1";
const CODEX_API="https://chatgpt.com/backend-api";

function exactBaseUrl(value:string, expected:string):boolean{
 return value===expected||value===expected+"/";
}

/** Compatibilidad local de la ruta, no elegibilidad de cuenta ni factura. */
export function isFastModeRouteEligible(route:FastModelRoute|undefined):route is FastModelRoute{
 if(!route||!isFastModeEligible(route.id))return false;
 return (
  route.provider==="openai"&&route.api==="openai-responses"&&exactBaseUrl(route.baseUrl,OPENAI_API)
 )||(
  route.provider==="openai-codex"&&route.api==="openai-codex-responses"&&exactBaseUrl(route.baseUrl,CODEX_API)
 );
}

export function createServiceTierBinding(
 route:FastModelRoute|undefined,tier:ServiceTier|undefined,
):ServiceTierBinding|undefined{
 if(!isServiceTier(tier)||!isFastModeRouteEligible(route))return undefined;
 return Object.freeze({route:Object.freeze({id:route.id,provider:route.provider,api:route.api,baseUrl:route.baseUrl}),tier});
}

function isPlainPayload(value:unknown):value is Record<string,unknown>{
 return typeof value==="object"&&value!==null&&
  (Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
}

/** Conserva la selección sólo ante la misma ruta y el mismo modelo del cuerpo real. */
export function applyBoundServiceTier(
 payload:unknown,binding:ServiceTierBinding|undefined,observedRoute:FastModelRoute|undefined,
):Record<string,unknown>|undefined{
 if(!binding||!isServiceTier(binding.tier)||!isFastModeRouteEligible(observedRoute)||
    !isPlainPayload(payload)||!Object.hasOwn(payload,"model")||payload.model!==observedRoute.id)return undefined;
 const {route}=binding;
 if(!route||route.id!==observedRoute.id||route.provider!==observedRoute.provider||
    route.api!==observedRoute.api||route.baseUrl!==observedRoute.baseUrl)return undefined;
 return applyServiceTier(payload,binding.tier,route.id);
}
