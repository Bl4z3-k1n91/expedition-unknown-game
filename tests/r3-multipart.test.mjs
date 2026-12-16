import assert from "node:assert/strict";
import test from "node:test";
import { parseR3Multipart } from "../api/ragtron-r3.js";
const type="multipart/form-data; boundary=b";
function body(fields={},archive=Buffer.from("zip")){let out="";for(const [k,v] of Object.entries(fields))out+=`--b\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;return Buffer.concat([Buffer.from(out+`--b\r\nContent-Disposition: form-data; name="archive"; filename="r3.zip"\r\n\r\n`),archive,Buffer.from("\r\n--b--")])}
test("Round 3 multipart parser accepts one bounded archive",()=>{const p=parseR3Multipart(body({room:"123456",player:"alpha",teamToken:"token",submissionId:"11111111-1111-4111-8111-111111111111",kind:"final"}),type);assert.equal(p.kind,"final");assert.ok(Buffer.isBuffer(p.archive))});
test("Round 3 multipart parser rejects malformed and unsafe input",()=>{assert.throws(()=>parseR3Multipart(Buffer.from("x"),type),{status:400});assert.throws(()=>parseR3Multipart(Buffer.alloc(80*1024+1),type),{status:413});assert.throws(()=>parseR3Multipart(body({room:"1",player:"a",teamToken:"t",submissionId:"x",kind:"final",extra:"x"}),type),{status:400})});
