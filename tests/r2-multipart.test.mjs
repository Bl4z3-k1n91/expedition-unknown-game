import assert from "node:assert/strict";
import test from "node:test";
import { parseMultipart } from "../api/ragtron-r2.js";

const type = "multipart/form-data; boundary=arena";
const valid = Buffer.from("--arena\r\nContent-Disposition: form-data; name=\"room\"\r\n\r\n123456\r\n--arena\r\nContent-Disposition: form-data; name=\"archive\"; filename=\"submission.zip\"\r\n\r\nzip\r\n--arena--");
const rejects = (body, contentType = type, status = 400) => assert.throws(() => parseMultipart(body, contentType), error => error.status === status);

test("bounded multipart parser accepts one archive and fields", () => { const result = parseMultipart(valid, type); assert.equal(result.fields.room, "123456"); assert.equal(result.archive.toString(), "zip"); });
test("bounded multipart parser rejects missing boundary", () => rejects(valid, "multipart/form-data"));
test("bounded multipart parser rejects truncated and malformed bodies", () => { rejects(valid.subarray(0, -5)); rejects(Buffer.from("--arena\r\nbad")); });
test("bounded multipart parser rejects oversized bodies", () => rejects(Buffer.alloc(1088 * 1024 + 1), type, 413));
test("bounded multipart parser rejects huge headers", () => rejects(Buffer.from(`--arena\r\n${"x".repeat(8193)}\r\n\r\nvalue\r\n--arena--`)));
test("bounded multipart parser rejects archive traversal filenames", () => rejects(Buffer.from("--arena\r\nContent-Disposition: form-data; name=\"archive\"; filename=\"../../x\"\r\n\r\nx\r\n--arena--")));
test("bounded multipart parser rejects oversized boundaries and missing closing boundaries", () => { rejects(valid, `multipart/form-data; boundary=${"x".repeat(201)}`); rejects(Buffer.from("--arena\r\nContent-Disposition: form-data; name=\"archive\"; filename=\"x.zip\"\r\n\r\nx\r\n--arena")); });
