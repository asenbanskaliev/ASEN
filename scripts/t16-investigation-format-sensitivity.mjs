// Standalone keyless experiment; not imported by the live campaign.
import assert from "node:assert/strict";
export const FORMAT_CLARIFICATION =
 " On the final answer write one line: one uppercase ASCII letter A–Z, exactly one ASCII space, then a 24-hour time with two digits, colon, two digits. Format example only: Z 00:01. Do not add a prefix, punctuation, formatting, extra whitespace, or a newline.";
export function clarifyKeylessFinalFormat(body,ordinal){
 assert.ok(Buffer.isBuffer(body)&&[1,2,3].includes(ordinal));
 const publicRequest=JSON.parse(body);
 assert.ok(Buffer.from(JSON.stringify(publicRequest)).equals(body));
 const {tools,messages}=publicRequest;
 assert.ok(Array.isArray(tools)&&Array.isArray(messages));
 if(ordinal<3){assert.equal(tools.length,1);assert.equal(messages.length,ordinal===1?2:4);return Buffer.from(body);}
 assert.equal(tools.length,0);
 assert.deepEqual(messages.map(x=>x.role),["system","user","assistant","tool","assistant","tool"]);
 messages[0].content+=FORMAT_CLARIFICATION;
 return Buffer.from(JSON.stringify(publicRequest));
}
