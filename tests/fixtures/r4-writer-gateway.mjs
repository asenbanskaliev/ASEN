import {createHash} from "node:crypto";

// Protocolo exclusivamente sintético: no importa Pi, red, entorno ni escritor.
export const FIXTURE = Object.freeze({
  task: "r4-fixture-writer",
  session: "r4-fixture-session",
  primary: "fixture/primary",
  alternative: "fixture/alternative",
  path: "r4-model-fallback.txt",
  content: "ASEN-R4-GATEWAY-FIXTURE"
});
const callId = "r4-fixture-write";
const digest = value => createHash("sha256").update(value).digest("hex");
const expectedSha256 = digest(FIXTURE.content);
const fields = (value, names) => value !== null && typeof value === "object" &&
  Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length === names.length &&
  names.every(key => Object.hasOwn(value, key));
const primarySelected = state => state?.task === FIXTURE.task && state?.session === FIXTURE.session &&
  state?.model === FIXTURE.primary && state?.switches === 0 && state?.consents === 0;
const fallbackSelected = state => state?.task === FIXTURE.task && state?.session === FIXTURE.session &&
  state?.model === FIXTURE.alternative && state?.switches === 1 && state?.consents === 1 &&
  state?.category === "rate_limit" && state?.fixtureApproved === true;

export function createR4WriterGatewayFixture({readFixtureHost, fakeTransport}) {
  if (typeof readFixtureHost !== "function" || typeof fakeTransport !== "function")
    throw new Error("Se requieren testigos sintéticos del anfitrión y transporte simulado");
  let phase = "waiting-primary";
  const counts = {local429: 0, mockAttempts: 0, writeOffered: 0, matchingFixtureWrites: 0,
    syntheticCloses: 0, rejected: 0};
  const reject = code => {
    counts.rejected++;
    phase = "failed";
    return Object.freeze({ok: false, code});
  };
  return Object.freeze({
    primary(model) {
      if (phase !== "waiting-primary" || model !== FIXTURE.primary || !primarySelected(readFixtureHost()))
        return reject("primary-not-selected");
      counts.local429++;
      phase = "waiting-switch";
      return Object.freeze({ok: false, status: 429, category: "rate_limit"});
    },
    async requestWrite(request) {
      if (phase !== "waiting-switch" || !fields(request, ["model", "task", "session"]) ||
          request.model !== FIXTURE.alternative || request.task !== FIXTURE.task ||
          request.session !== FIXTURE.session || !fallbackSelected(readFixtureHost()))
        return reject("alternative-not-authorized");
      // Reservar antes de invocar el transporte; nunca repetir tras respuesta incierta.
      phase = "reserved";
      counts.mockAttempts++;
      let response;
      try {
        response = await fakeTransport(Object.freeze({
          model: FIXTURE.alternative, task: FIXTURE.task, session: FIXTURE.session,
          input: "Escribir exclusivamente el marcador del fixture", maxCalls: 1
        }));
      } catch {
        return reject("mock-transport-failed");
      }
      if (phase !== "reserved" || !fallbackSelected(readFixtureHost()))
        return reject("mock-reservation-no-longer-live");
      const calls = response?.calls;
      const call = calls?.[0];
      if (!fields(response, ["model", "finishReason", "calls"]) ||
          response.model !== FIXTURE.alternative || response.finishReason !== "tool_calls" ||
          !Array.isArray(calls) || calls.length !== 1 || !fields(call, ["id", "name", "input"]) ||
          call.id !== callId || call.name !== "write" || !fields(call.input, ["path", "content"]) ||
          call.input.path !== FIXTURE.path || call.input.content !== FIXTURE.content)
        return reject("mock-response-outside-fixture");
      phase = "offered";
      counts.writeOffered++;
      return Object.freeze({ok: true, offer: Object.freeze({id: callId, path: FIXTURE.path, content: FIXTURE.content})});
    },
    observeAndClose(witness) {
      if (phase !== "offered" || !fallbackSelected(readFixtureHost()) ||
          !fields(witness, ["id", "startedAfterSwitch", "starts", "successfulEnds", "changedPaths", "bytes", "sourceUnchanged"]) ||
          witness.id !== callId || witness.startedAfterSwitch !== true || witness.starts !== 1 ||
          witness.successfulEnds !== 1 || witness.sourceUnchanged !== true ||
          !Array.isArray(witness.changedPaths) || witness.changedPaths.length !== 1 ||
          witness.changedPaths[0] !== FIXTURE.path || !Buffer.isBuffer(witness.bytes) ||
          witness.bytes.length !== Buffer.byteLength(FIXTURE.content) || digest(witness.bytes) !== expectedSha256)
        return reject("fixture-write-not-observed");
      phase = "closed";
      counts.matchingFixtureWrites++;
      counts.syntheticCloses++;
      return Object.freeze({ok: true, close: "synthetic-only"});
    },
    receipt: () => Object.freeze({
      ...counts, phase, fixtureExpectedSha256: expectedSha256,
      schema: "asen.r4.gateway-fixture/v1", evidence: "SYNTHETIC_TEST_ONLY",
      realProviderAttempted: false, writerAuthority: false, globalFull: false
    })
  });
}
