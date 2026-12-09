import test from "node:test";
import assert from "node:assert/strict";
import {createR4WriterGatewayFixture, FIXTURE} from "./fixtures/r4-writer-gateway.mjs";

const id = "r4-fixture-write";
const {task, session, primary, alternative, path, content} = FIXTURE;
const request = {task, session, model: alternative};
const validResponse = () => ({
  model: alternative,
  finishReason: "tool_calls",
  calls: [{id, name: "write", input: {path, content}}]
});
const validWitness = () => ({
  id, startedAfterSwitch: true, starts: 1, successfulEnds: 1, changedPaths: [path],
  bytes: Buffer.from(content), sourceUnchanged: true
});
function setup(fakeTransport = async () => validResponse()) {
  let host = {task, session, model: primary, switches: 0, consents: 0};
  const gateway = createR4WriterGatewayFixture({readFixtureHost: () => host, fakeTransport});
  function failPrimary() {
    assert.deepEqual(gateway.primary(primary), {ok: false, status: 429, category: "rate_limit"});
  }
  function selectAlternative(overrides = {}) {
    host = {task, session, model: alternative, switches: 1, consents: 1, category: "rate_limit",
      fixtureApproved: true, ...overrides};
  }
  return {gateway, failPrimary, selectAlternative};
}

test("un 429 y una oferta del transporte falso no acreditan una escritura", async () => {
  const credentialSentinel = "MARCADOR_SINTETICO_NO_PROPAGAR";
  const sent = [];
  const {gateway, failPrimary, selectAlternative} = setup(async input => {
    // Solo el doble de transporte conoce su marcador privado.
    assert.equal(credentialSentinel.startsWith("MARCADOR_"), true);
    sent.push(input);
    return validResponse();
  });
  failPrimary();
  assert.equal(gateway.receipt().mockAttempts, 0);
  selectAlternative();
  assert.deepEqual(await gateway.requestWrite(request), {ok: true, offer: {id, path, content}});
  assert.equal(gateway.receipt().matchingFixtureWrites, 0);
  assert.equal(gateway.receipt().syntheticCloses, 0);
  assert.deepEqual(sent, [{
    model: alternative, task, session, input: "Escribir exclusivamente el marcador del fixture", maxCalls: 1
  }]);
  assert.deepEqual(gateway.observeAndClose(validWitness()), {ok: true, close: "synthetic-only"});
  const receipt = gateway.receipt();
  assert.deepEqual([receipt.local429, receipt.mockAttempts, receipt.writeOffered, receipt.matchingFixtureWrites,
    receipt.syntheticCloses, receipt.rejected], [1, 1, 1, 1, 1, 0]);
  assert.deepEqual([receipt.evidence, receipt.realProviderAttempted, receipt.writerAuthority, receipt.globalFull],
    ["SYNTHETIC_TEST_ONLY", false, false, false]);
  assert.equal(JSON.stringify({sent, receipt}).includes(credentialSentinel), false);
  assert.equal(gateway.observeAndClose(validWitness()).ok, false);
  assert.equal(gateway.receipt().syntheticCloses, 1);
});

test("selección y permiso exactos restringen el modelo, la tarea y la sesión antes del transporte", async () => {
  const before = setup();
  assert.equal((await before.gateway.requestWrite(request)).ok, false);
  assert.equal(before.gateway.receipt().mockAttempts, 0);
  for (const [state, message] of [
    [{switches: 0}, request], [{consents: 2}, request], [{fixtureApproved: false}, request],
    [{category: "unknown"}, request], [{session: "otra"}, request],
    [{}, {...request, model: primary}], [{}, {...request, task: "otra"}],
    [{}, {...request, session: "otra"}], [{}, {...request, extra: "MARCADOR_SINTETICO_NO_PROPAGAR"}]
  ]) {
    const {gateway, failPrimary, selectAlternative} = setup();
    failPrimary();
    selectAlternative(state);
    assert.equal((await gateway.requestWrite(message)).ok, false);
    assert.equal(gateway.receipt().mockAttempts, 0);
    assert.equal(gateway.receipt().writeOffered, 0);
  }
  const badPrimary = setup();
  badPrimary.selectAlternative();
  assert.equal(badPrimary.gateway.primary(primary).ok, false);
  assert.equal(badPrimary.gateway.receipt().local429, 0);
});

test("dos solicitudes simultáneas reservan como máximo una llamada y no liberan una escritura ambigua", async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const {gateway, failPrimary, selectAlternative} = setup(async () => { calls++; return pending; });
  failPrimary();
  selectAlternative();
  const first = gateway.requestWrite(request);
  assert.equal(calls, 1);
  assert.equal((await gateway.requestWrite(request)).ok, false);
  release(validResponse());
  assert.equal((await first).ok, false);
  assert.equal(calls, 1);
  assert.equal(gateway.receipt().writeOffered, 0);
});

test("cambio de estado, fallo o herramientas fuera de alcance no producen oferta ni reintento", async () => {
  const first = setup(async () => {
    first.selectAlternative({fixtureApproved: false});
    return validResponse();
  });
  first.failPrimary();
  first.selectAlternative();
  assert.equal((await first.gateway.requestWrite(request)).code, "mock-reservation-no-longer-live");
  const samples = [
    async () => { throw Error("FALLO_NUNCA_SE_COPIA"); },
    async () => ({...validResponse(), model: primary}),
    async () => ({...validResponse(), finishReason: "stop"}),
    async () => ({...validResponse(), calls: [...validResponse().calls, ...validResponse().calls]}),
    async () => ({...validResponse(), calls: [{id, name: "otra", input: {path, content}}]}),
    async () => ({...validResponse(), calls: [{id, name: "write", input: {path: "otra.txt", content}}]}),
    async () => ({...validResponse(), calls: [{id, name: "write", input: {path, content: "otro"}}]})
  ];
  for (const transport of samples) {
    const {gateway, failPrimary, selectAlternative} = setup(transport);
    failPrimary();
    selectAlternative();
    const result = await gateway.requestWrite(request);
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(result).includes("FALLO_NUNCA_SE_COPIA"), false);
    assert.equal((await gateway.requestWrite(request)).ok, false);
    assert.equal(gateway.receipt().mockAttempts, 1);
    assert.equal(gateway.receipt().writeOffered, 0);
  }
});

test("el cierre sintético exige una escritura exacta, única y observada después del cambio", async () => {
  for (const change of [
    {id: "otra"}, {startedAfterSwitch: false}, {starts: 2}, {successfulEnds: 0},
    {changedPaths: [path, "otra.txt"]}, {bytes: Buffer.from(content + "\n")}, {sourceUnchanged: false}
  ]) {
    const {gateway, failPrimary, selectAlternative} = setup();
    failPrimary();
    selectAlternative();
    assert.equal((await gateway.requestWrite(request)).ok, true);
    assert.equal(gateway.observeAndClose({...validWitness(), ...change}).ok, false);
    assert.equal(gateway.receipt().matchingFixtureWrites, 0);
    assert.equal(gateway.receipt().syntheticCloses, 0);
  }
});
