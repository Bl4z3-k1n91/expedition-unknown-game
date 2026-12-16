import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fail } from "../../core/rooms/access.js";
const root=fileURLToPath(new URL("../..",import.meta.url));
const dir=()=>path.resolve(process.env.RAGTRON_R3_ARTIFACT_DIR||path.join(root,"data","private","ragtron","r3","artifacts"));
const python=()=>process.env.RAGTRON_PYTHON||(process.platform==="win32"?"python":"python3");
export function storeR3Archive(id,contents){if(!Buffer.isBuffer(contents)||!contents.length||contents.length>64*1024)fail(413,"Round 3 submission exceeds the 64 KiB limit.");if(!/^[0-9a-f-]{36}$/i.test(id))fail(400,"A UUID submission ID is required.");fs.mkdirSync(dir(),{recursive:true,mode:0o700});const target=path.join(dir(),`${id}.zip`),sha=createHash("sha256").update(contents).digest("hex");if(fs.existsSync(target)){if(createHash("sha256").update(fs.readFileSync(target)).digest("hex")!==sha)fail(409,"Submission ID is already in use.");return {path:target,sha256:sha,bytes:contents.length,existing:true}}const temporary=path.join(dir(),`.incoming-${randomUUID()}.zip`);try{fs.writeFileSync(temporary,contents,{flag:"wx",mode:0o600});const result=JSON.parse(execFileSync(python(),["-m","ragtron.r3.submission",temporary],{encoding:"utf8",timeout:15000,windowsHide:true}));fs.renameSync(temporary,target);return {path:target,sha256:result.sha256,bytes:result.bytes,config:result.config,existing:false}}catch(error){fail(400,String(error.stderr||error.message||"Invalid Round 3 submission.").replace(/^ragtron-r3-submission:\s*/,""))}finally{fs.rmSync(temporary,{force:true})}}
