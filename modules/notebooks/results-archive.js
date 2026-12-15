import { inflateRawSync } from "node:zlib";

const table = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});
const crc32 = bytes => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

// Bounded, in-memory reader for ordinary stored/deflated ZIPs. Never extracts paths.
// ZIP64, encrypted files, links, directories and unlisted members are rejected.
export function readResultsArchive(bytes, contract) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 22 || bytes.length > 50 * 1024 * 1024) throw new Error("Invalid results ZIP size.");
  if (contract.transport !== "results-zip-and-notebook") throw new Error("Issuance does not use results.zip transport.");
  const allowed = new Map(contract.requiredFiles.filter(file => ["artifact", "checksums"].includes(file.role)).map(file => [file.name, file]));
  let end = -1;
  for (let cursor = bytes.length - 22; cursor >= Math.max(0, bytes.length - 65557); cursor--) {
    if (bytes.readUInt32LE(cursor) === 0x06054b50 && cursor + 22 + bytes.readUInt16LE(cursor + 20) === bytes.length) { end = cursor; break; }
  }
  if (end < 0 || bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0) throw new Error("Invalid or multi-disk results ZIP.");
  const count = bytes.readUInt16LE(end + 10), directorySize = bytes.readUInt32LE(end + 12), directory = bytes.readUInt32LE(end + 16);
  if (!count || count > 64 || count !== allowed.size || bytes.readUInt16LE(end + 8) !== count || directory + directorySize !== end) throw new Error("Results ZIP file inventory mismatch.");
  let cursor = directory, total = 0;
  const files = [], seen = new Set(), ranges = [];
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error("Invalid ZIP directory entry.");
    const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10), checksum = bytes.readUInt32LE(cursor + 16);
    const compressed = bytes.readUInt32LE(cursor + 20), size = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28), extraLength = bytes.readUInt16LE(cursor + 30), commentLength = bytes.readUInt16LE(cursor + 32);
    const offset = bytes.readUInt32LE(cursor + 42), attributes = bytes.readUInt32LE(cursor + 38), kind = (attributes >>> 16) & 0xf000;
    if (cursor + 46 + nameLength + extraLength + commentLength > end) throw new Error("Truncated ZIP directory entry.");
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength), name = nameBytes.toString("utf8"), spec = allowed.get(name);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) || name.includes("..") || !spec || seen.has(name)) throw new Error("Unsafe, unexpected or duplicate ZIP member.");
    seen.add(name);
    if ((flags & ~0x0808) !== 0 || ![0, 8].includes(method) || ![0, 0x8000].includes(kind) || bytes.readUInt16LE(cursor + 34) !== 0
      || !size || size > Math.min(spec.maxBytes, 50 * 1024 * 1024) || compressed === 0xffffffff || size === 0xffffffff) throw new Error("Unsupported or oversized ZIP member.");
    total += size;
    if (total > 64 * 1024 * 1024 || offset + 30 > directory || bytes.readUInt32LE(offset) !== 0x04034b50) throw new Error("Invalid ZIP member bounds.");
    const localNameLength = bytes.readUInt16LE(offset + 26), localExtraLength = bytes.readUInt16LE(offset + 28);
    const start = offset + 30 + localNameLength + localExtraLength, finish = start + compressed;
    if (finish > directory || start > directory || bytes.readUInt16LE(offset + 6) !== flags || bytes.readUInt16LE(offset + 8) !== method
      || !bytes.subarray(offset + 30, offset + 30 + localNameLength).equals(nameBytes)
      || ranges.some(([a, b]) => offset < b && finish > a)) throw new Error("Overlapping or inconsistent ZIP member.");
    ranges.push([offset, finish]);
    const compressedBytes = bytes.subarray(start, finish);
    const content = method === 0 ? Buffer.from(compressedBytes) : inflateRawSync(compressedBytes, { maxOutputLength: size });
    if (content.length !== size || crc32(content) !== checksum) throw new Error("ZIP member size or CRC mismatch.");
    files.push({ name, content });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end) throw new Error("Unexpected ZIP directory data.");
  return files;
}
