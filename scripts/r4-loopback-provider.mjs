import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {once} from "node:events";
import {createR4NvidiaExchange} from "./r4-nvidia-exchange.mjs";
import {R4_NVIDIA_CONTRACT as contract} from "./r4-nvidia-request.mjs";

export const PROVIDER = "asen-r4-fixture";
export const PRIMARY = PROVIDER + "/primary";
export const OFFLINE_ALTERNATIVE = PROVIDER + "/alternative";
const MAX_BODY_BYTES = 192_000;

export async function startR4Loopback({offline, writePath, content, primarySelected, alternativeSelected, observeExactWrite}) {
  if(writePath!==contract.path||content!==contract.content)throw new Error("Caso R4 fuera del contrato");
  const exchange=createR4NvidiaExchange();
  // Respuestas de laboratorio que pasan por el mismo contrato que usará la pasarela.
  // El servidor no envía al proveedor la petición reservada ni propaga el prompt de Pi.
  const simulated=(finish_reason,message)=>({status:200,contentType:"application/json",
    body:Buffer.from(JSON.stringify({model:contract.model,choices:[{index:0,finish_reason,message}]}))});
  const localKey = randomBytes(32).toString("hex");
  const counters = {primary429: 0, alternativeRequests: 0, writeOffered: 0, finalResponses: 0, rejected: 0};
  const reply = (res, status, message) => {
    res.writeHead(status, {"content-type": "application/json", "cache-control": "no-store"});
    res.end(JSON.stringify({error: {message, type: status === 429 ? "rate_limit_error" : "invalid_request_error"}}));
  };
  const emit = (res, suffix, deltas) => {
    res.writeHead(200, {"content-type": "text/event-stream", "cache-control": "no-store"});
    for (const [delta, finish_reason] of deltas) {
      const row = {id: "chatcmpl-r4-" + suffix, object: "chat.completion.chunk", created: 1,
        model: "alternative", choices: [{index: 0, delta, finish_reason}]};
      res.write("data: " + JSON.stringify(row) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  };
  let checkingFinal = false;
  const callId = "call_asen_r4_write_" + randomBytes(8).toString("hex");
  const server = createServer((req, res) => {
    const reject = (status) => {
      counters.rejected++;
      exchange.abort();
      reply(res, status, "Solicitud ajena a la secuencia cerrada de R4");
    };
    void (async () => {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions" ||
          req.headers.authorization !== "Bearer " + localKey) { reject(403); return; }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) throw Error("Solicitud R4 demasiado grande");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!Array.isArray(body?.messages) || body.stream !== true || counters.rejected !== 0) { reject(400); return; }
      if (body.model === "primary" && counters.primary429 === 0 && primarySelected()) {
        counters.primary429++;
        reply(res, 429, "429 rate limit (fallo controlado de R4)");
        return;
      }
      if (!offline || body.model !== "alternative" || counters.primary429 !== 1 || !alternativeSelected()) {
        reject(403);
        return;
      }
      if (counters.alternativeRequests === 0 && body.tools?.some(tool => tool?.function?.name === "write") &&
          !body.messages.some(message => message?.role === "tool")) {
        const proposed=exchange.reserveProposal();
        if(!proposed.ok){reject(403);return;}
        const response=exchange.acceptProposal(proposed.ticket,simulated("tool_calls",{role:"assistant",tool_calls:[
          {id:callId,type:"function",function:{name:"write",arguments:JSON.stringify({path:writePath,content})}}
        ]}));
        if(!response.ok){reject(403);return;}
        counters.alternativeRequests++;
        counters.writeOffered++;
        const tool_calls=[{index:0,id:response.toolCallId,type:"function",
          function:{name:"write",arguments:JSON.stringify({path:response.path,content:response.content})}}];
        emit(res, "write", [[{role: "assistant", tool_calls}, null], [{}, "tool_calls"]]);
        return;
      }
      const toolResults=body.messages.filter(message=>message?.role==="tool");
      if (counters.alternativeRequests === 1 && !checkingFinal && toolResults.length===1 && toolResults[0].tool_call_id===callId) {
        // El cuerpo de Pi indica qué llamada terminó, pero no acredita la escritura.
        // Reservar primero: una continuación concurrente invalida el turno.
        checkingFinal = true;
        const observed=await observeExactWrite?.(callId);
        if (counters.rejected!==0 || !alternativeSelected()) { reject(403); return; }
        const reserved=exchange.reserveFinal(observed);
        if(!reserved.ok){reject(403);return;}
        const final=exchange.acceptFinal(reserved.ticket,simulated("stop",{role:"assistant",content:contract.finalText}));
        if(!final.ok){reject(403);return;}
        counters.alternativeRequests++;
        counters.finalResponses++;
        emit(res, "done", [[{role: "assistant", content: contract.finalText}, null], [{}, "stop"]]);
        return;
      }
      reject(403);
    })().catch(() => { if (!res.headersSent) reject(400); else res.destroy(); });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const {port} = server.address();
  const model = id => ({id, name: "R4 " + id, reasoning: false, input: ["text"],
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0}, contextWindow: 32768, maxTokens: 1024});
  return {
    models: {providers: {[PROVIDER]: {baseUrl: "http://127.0.0.1:" + port + "/v1",
      apiKey: localKey, api: "openai-completions",
      models: [model("primary"), ...(offline ? [model("alternative")] : [])]}}},
    writeCallId: callId,
    receipt: () => ({...counters}),
    exchangeReceipt:()=>exchange.receipt(),
    close: async () => { const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server.closeAllConnections(); await closed; }
  };
}
