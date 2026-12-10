import assert from "node:assert/strict";
import test from "node:test";
import {likelyMemoryCredential} from "../src/memory/privacy.js";

test("privacidad de memoria: credenciales JSON y controles que ocultan la asignación",()=>{
 for(const example of [
  '{"password":"synthetic-fixture-only"}',
  '"api_key" : "synthetic-fixture-only"',
  "api_key\u202a=synthetic-fixture-only",
  "api_\u200dkey=synthetic-fixture-only",
  "access_token\u202e=synthetic-fixture-only",
 ])assert.equal(likelyMemoryCredential(example),true,example);
 assert.equal(likelyMemoryCredential("El horario fue verificado en el calendario."),false);
});
