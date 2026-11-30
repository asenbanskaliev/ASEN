import test from "node:test";
import assert from "node:assert/strict";
import {planReviewRisk} from "../src/review/review-risk.js";

test("plans only the named review lenses and requires an independent verifier for high risk",()=>{
 const plan=planReviewRisk({riskId:"permissions",reason:"changes private view ACLs",severity:"high",lenses:["risk","reliability"]});
 assert.deepEqual(plan.lenses,["risk","reliability"]);assert.equal(plan.independentVerifier,true);assert.equal(plan.status,"planned");
});

test("low-risk review remains proportional and does not create verification authority",()=>{
 const plan=planReviewRisk({riskId:"docs",reason:"updates command examples",severity:"low",lenses:["readability"]});
 assert.equal(plan.independentVerifier,false);assert.deepEqual(plan.lenses,["readability"]);
});

test("rejects malformed, duplicated, empty, or invented review lenses",()=>{
 for(const value of [
  {riskId:"x",reason:"y",severity:"high",lenses:[]},
  {riskId:"x",reason:"y",severity:"high",lenses:["risk","risk"]},
  {riskId:"x",reason:"y",severity:"high",lenses:["invented"]},
 ])assert.throws(()=>planReviewRisk(value as never));
});


test("G04 conserva una única decisión de riesgo y rechaza listas dispersas o accesores",()=>{
 const valid={riskId:"x",reason:"y",severity:"high",lenses:["risk"]} as const;
 let reads=0;const accessor={...valid,get severity(){reads++;return "low";}};
 assert.throws(()=>planReviewRisk(accessor as never),/plain data/u);assert.equal(reads,0);
 const hole=Array(1);assert.throws(()=>planReviewRisk({...valid,lenses:hole} as never),/lenses/u);
 const access=["risk"];Object.defineProperty(access,"0",{get(){reads++;return "risk";}});
 assert.throws(()=>planReviewRisk({...valid,lenses:access} as never),/lenses/u);assert.equal(reads,0);
 assert.equal(planReviewRisk(valid).independentVerifier,true);
});
