import {AssertionError} from "node:assert";

const codes=new Set(["ENOENT","EACCES","EPERM","EEXIST","ESRCH","ETIMEDOUT"]);
const signals=new Set(["SIGKILL","SIGTERM","SIGINT","SIGHUP","SIGABRT","SIGSEGV","SIGBUS","SIGILL","SIGFPE","SIGQUIT","SIGPIPE","SIGTRAP","SIGSYS","SIGXCPU","SIGXFSZ"]);

/** Devuelve únicamente identificadores cerrados, nunca mensajes ni datos del modelo. */
export function classifyWriterFailure(error){
 if(error instanceof AssertionError)return "assertion-failed";
 if(error instanceof SyntaxError)return "invalid-json";
 if(error instanceof Error && typeof error.code==="string" && codes.has(error.code))return "system-"+error.code;
 return "unexpected-error";
}

/** Normaliza el resultado del proceso propietario sin exponer texto libre. */
export function writerExitReceipt(code,signal){
 return {event:"exit",code:Number.isInteger(code)&&code>=0&&code<=255?code:null,signal:signal===null?null:signals.has(signal)?signal:"unknown"};
}
