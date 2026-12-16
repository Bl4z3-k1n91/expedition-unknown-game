import { json } from "./_gateway.js";
import { acceptR2Upload } from "../events/ragtron/r2/round-two.js";

export function parseMultipart(body, contentType = "") {
  if (!Buffer.isBuffer(body) || body.length > 1088 * 1024) throw Object.assign(new Error("Upload exceeds the request limit."), { status: 413 });
  const found = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!found) throw Object.assign(new Error("multipart/form-data boundary required."), { status: 400 });
  const token = found[1] || found[2]; if (token.length < 1 || token.length > 200 || /[\r\n]/.test(token)) throw Object.assign(new Error("Invalid multipart boundary."), { status: 400 });
  const boundary = Buffer.from(`--${token}`); const marker = Buffer.concat([Buffer.from("\r\n"), boundary]);
  if (!body.subarray(0, boundary.length).equals(boundary)) throw Object.assign(new Error("Malformed multipart body."), { status: 400 });
  let cursor = boundary.length, archive = null; const fields = Object.create(null);
  while (!body.subarray(cursor, cursor + 2).equals(Buffer.from("--"))) {
    if (!body.subarray(cursor, cursor + 2).equals(Buffer.from("\r\n"))) throw Object.assign(new Error("Malformed multipart boundary."), { status: 400 });
    cursor += 2; const headersEnd = body.indexOf(Buffer.from("\r\n\r\n"), cursor);
    if (headersEnd < 0 || headersEnd - cursor > 8192) throw Object.assign(new Error("Malformed multipart headers."), { status: 400 });
    const hit = /name="([^"]+)"(?:;\s*filename="([^"]*)")?/i.exec(body.subarray(cursor, headersEnd).toString("latin1"));
    if (!hit) throw Object.assign(new Error("Malformed multipart part."), { status: 400 });
    cursor = headersEnd + 4; const next = body.indexOf(marker, cursor);
    if (next < 0) throw Object.assign(new Error("Truncated multipart body."), { status: 400 });
    const value = body.subarray(cursor, next); cursor = next + 2 + boundary.length;
    if (hit[2] !== undefined) { if (hit[1] !== "archive" || archive || /[\\/]|\.\./.test(hit[2])) throw Object.assign(new Error("Unsafe archive filename."), { status: 400 }); archive = value; }
    else { if (Object.hasOwn(fields, hit[1]) || value.length > 256) throw Object.assign(new Error("Invalid multipart field."), { status: 400 }); fields[hit[1]] = value.toString("utf8"); }
  }
  if (!body.subarray(cursor, cursor + 2).equals(Buffer.from("--")) || cursor + 2 !== body.length) throw Object.assign(new Error("Multipart closing boundary required."), { status: 400 });
  if (!archive) throw Object.assign(new Error("Exactly one archive file is required."), { status: 400 }); return { fields, archive };
}
export default function handler(req,res){ if(req.method!=="POST") return json(res,405,{error:"POST required"}); try { const {fields,archive}=parseMultipart(req.rawBody,req.headers?.["content-type"]); const value=acceptR2Upload({...fields,archive}); return json(res,202,value); } catch(error){ return json(res,error.status||500,{error:error.status?error.message:"Round 2 upload failed."}); } }
