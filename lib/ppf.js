/**
 * PPF patching in the browser (PPF 1.0, 2.0 and 3.0), with no server.
 *
 * The patched image is never copied into memory: the result is a Blob made of
 * slices of the user's own file (which the browser reads from disk when the
 * download is saved) plus small buffers for the parts the patches change.
 * A 2 GB ISO with an 80 MB patch only needs the changed sectors in memory.
 *
 * This module has no React and no DOM dependency apart from Blob / fetch, so it
 * also runs in Node (>= 20, with fs.openAsBlob) for testing.
 */

const SECTOR = 2048;
// Changed areas closer than this are read and kept together (fewer reads and
// fewer Blob parts, at the cost of copying a little unchanged data).
const MERGE_GAP = 64 * 1024;
// Largest piece of the image read into memory at once.
const MAX_RUN = 16 * 1024 * 1024;
const READ_CHUNK = 16 * 1024 * 1024;

const DIZ_BEGIN = "@BEGIN_FILE_ID.DIZ";
const DIZ_END = "@END_FILE_ID.DIZ";

export class PpfError extends Error {
  constructor(message) {
    super(message);
    this.name = "PpfError";
  }
}

const latin1 = new TextDecoder("windows-1252");

function asciiAt(bytes, at, text) {
  if (at < 0 || at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[at + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function lastIndexOfAscii(bytes, text, from) {
  for (let i = bytes.length - text.length; i >= from; i--) {
    if (asciiAt(bytes, i, text)) return i;
  }
  return -1;
}

function indexOfAscii(bytes, text, from) {
  for (let i = from; i <= bytes.length - text.length; i++) {
    if (asciiAt(bytes, i, text)) return i;
  }
  return -1;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Cancelado", "AbortError");
  }
}

/**
 * Reads a PPF file. Returns its records as parallel typed arrays (offsets,
 * lengths, where each record's data starts in `bytes`), so even patches with
 * hundreds of thousands of records stay small.
 */
export function parsePpf(input, name = "patch") {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fail = (why) => {
    throw new PpfError(`${name}: ${why}`);
  };

  if (bytes.length < 56) fail("o arquivo é pequeno demais para ser um patch PPF.");
  const version = { PPF10: 1, PPF20: 2, PPF30: 3 }[latin1.decode(bytes.subarray(0, 5))];
  if (!version) fail("não é um patch PPF (PPF 1.0, 2.0 ou 3.0).");

  const description = latin1.decode(bytes.subarray(6, 56)).trim();
  let pos = 56;
  let offsetSize = 4;
  let undo = false;
  let imageType = 0;
  let blockCheck = null;
  let inputSize = null;

  if (version === 2) {
    if (bytes.length < 1084) fail("o cabeçalho do PPF 2.0 está incompleto.");
    inputSize = view.getUint32(56, true);
    blockCheck = bytes.subarray(60, 1084);
    pos = 1084;
  } else if (version === 3) {
    if (bytes.length < 60) fail("o cabeçalho do PPF 3.0 está incompleto.");
    imageType = bytes[56];
    undo = bytes[58] !== 0;
    offsetSize = 8;
    pos = 60;
    if (bytes[57] !== 0) {
      if (bytes.length < 1084) fail("o cabeçalho do PPF 3.0 está incompleto.");
      blockCheck = bytes.subarray(60, 1084);
      pos = 1084;
    }
  }
  // Where PPF-O-Matic / ApplyPPF compare the 1024 "block check" bytes.
  const blockCheckOffset = imageType === 1 ? 0x80a0 : 0x9320;

  // Optional FILE_ID.DIZ text at the end (PPF 2.0 / 3.0).
  let end = bytes.length;
  let diz = null;
  if (version > 1) {
    const begin = lastIndexOfAscii(bytes, DIZ_BEGIN, Math.max(pos, bytes.length - 4096));
    if (begin >= 0) {
      const finish = indexOfAscii(bytes, DIZ_END, begin);
      if (finish >= 0) {
        end = begin;
        diz = latin1.decode(bytes.subarray(begin + DIZ_BEGIN.length, finish)).trim() || null;
      }
    }
  }

  const header = offsetSize + 1;
  const dataFactor = undo ? 2 : 1;
  let count = 0;
  for (let p = pos; p < end; count++) {
    if (p + header > end) fail("o patch está corrompido (registro incompleto).");
    p += header + bytes[p + offsetSize] * dataFactor;
    if (p > end) fail("o patch está corrompido (registro incompleto).");
  }

  const offsets = new Float64Array(count);
  const lengths = new Uint8Array(count);
  const dataAt = new Uint32Array(count);
  let maxEnd = 0;
  let patchedBytes = 0;
  let sorted = true;
  let p = pos;
  for (let i = 0; i < count; i++) {
    const offset =
      offsetSize === 8
        ? view.getUint32(p, true) + view.getUint32(p + 4, true) * 2 ** 32
        : view.getUint32(p, true);
    const length = bytes[p + offsetSize];
    if (i && offset < offsets[i - 1]) sorted = false;
    offsets[i] = offset;
    lengths[i] = length;
    dataAt[i] = p + header;
    if (length && offset + length > maxEnd) maxEnd = offset + length;
    patchedBytes += length;
    p += header + length * dataFactor;
  }

  return {
    name,
    version,
    description,
    diz,
    imageType,
    blockCheck,
    blockCheckOffset,
    inputSize,
    count,
    offsets,
    lengths,
    dataAt,
    bytes,
    maxEnd,
    patchedBytes,
    sorted,
  };
}

/**
 * Checks that `file` is the image `patch` was made for, as far as the patch
 * itself can tell (PPF 2.0 input size, PPF 2.0 / 3.0 block check). Returns a
 * list of problems in Portuguese; empty when nothing is wrong.
 */
export async function checkPatchAgainstImage(patch, file) {
  const problems = [];
  if (patch.inputSize && patch.inputSize !== file.size) {
    problems.push(
      `"${patch.name}" foi feito para um arquivo de ${formatBytes(patch.inputSize)}, mas o seu tem ${formatBytes(file.size)}.`
    );
  }
  if (patch.blockCheck) {
    const at = patch.blockCheckOffset;
    const found = new Uint8Array(await file.slice(at, at + 1024).arrayBuffer());
    const same =
      found.length === 1024 && found.every((byte, i) => byte === patch.blockCheck[i]);
    if (!same) {
      problems.push(`"${patch.name}" não reconhece esta imagem (a verificação de bloco do PPF falhou).`);
    }
  }
  return problems;
}

let crcTables = null;

function getCrcTables() {
  if (crcTables) return crcTables;
  // Slicing-by-8 tables: ~1 GB/s in modern JS engines.
  const t = new Int32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  for (let n = 0; n < 256; n++) {
    let c = t[n];
    for (let k = 1; k < 8; k++) {
      c = t[c & 0xff] ^ (c >>> 8);
      t[k * 256 + n] = c;
    }
  }
  crcTables = t;
  return t;
}

function crc32Update(crc, buf) {
  const t = getCrcTables();
  let c = ~crc;
  let i = 0;
  const end8 = buf.length - (buf.length % 8);
  while (i < end8) {
    const a = c ^ (buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24));
    c =
      t[1792 + (a & 0xff)] ^
      t[1536 + ((a >>> 8) & 0xff)] ^
      t[1280 + ((a >>> 16) & 0xff)] ^
      t[1024 + (a >>> 24)] ^
      t[768 + buf[i + 4]] ^
      t[512 + buf[i + 5]] ^
      t[256 + buf[i + 6]] ^
      t[buf[i + 7]];
    i += 8;
  }
  while (i < buf.length) c = t[(c ^ buf[i++]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** CRC32 of a Blob / File, read in pieces. `onProgress(fraction)`. */
export async function crc32OfBlob(blob, { onProgress, signal } = {}) {
  let crc = 0;
  for (let at = 0; at < blob.size; at += READ_CHUNK) {
    throwIfAborted(signal);
    const chunk = new Uint8Array(await blob.slice(at, at + READ_CHUNK).arrayBuffer());
    crc = crc32Update(crc, chunk);
    onProgress?.(Math.min(1, (at + chunk.length) / blob.size));
  }
  return crc >>> 0;
}

export function crcToHex(crc) {
  return (crc >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

/** Record indexes of `patch` ordered by offset (file order kept for equal offsets). */
function sortedOrder(patch) {
  const order = new Uint32Array(patch.count);
  for (let i = 0; i < order.length; i++) order[i] = i;
  return order.sort((a, b) => patch.offsets[a] - patch.offsets[b] || a - b);
}

/**
 * Applies `patches` (results of parsePpf), in order, to `file` (a File or
 * Blob). Later patches win where two patches change the same byte, like
 * applying them one after the other. Resolves to the patched image as a Blob.
 * `onProgress(fraction)`.
 */
export async function buildPatchedImage(file, patches, { onProgress, signal } = {}) {
  const size = file.size;
  let outSize = size;
  for (const patch of patches) outSize = Math.max(outSize, patch.maxEnd);

  // 1. Which sectors any patch writes to.
  const sectorCount = Math.ceil(outSize / SECTOR);
  const dirty = new Uint8Array(sectorCount);
  for (const patch of patches) {
    const { offsets, lengths } = patch;
    for (let i = 0; i < patch.count; i++) {
      const length = lengths[i];
      if (!length) continue;
      const last = Math.floor((offsets[i] + length - 1) / SECTOR);
      for (let s = Math.floor(offsets[i] / SECTOR); s <= last; s++) dirty[s] = 1;
    }
  }

  // 2. Those sectors grouped into runs of at most MAX_RUN bytes.
  const runs = [];
  const addSpan = (start, end) => {
    for (let a = start; a < end; a += MAX_RUN) {
      const b = Math.min(end, a + MAX_RUN);
      const last = runs[runs.length - 1];
      if (last && a - last[1] <= MERGE_GAP && b - last[0] <= MAX_RUN) last[1] = b;
      else runs.push([a, b]);
    }
  };
  for (let s = 0; s < sectorCount; ) {
    if (!dirty[s]) {
      s++;
      continue;
    }
    let e = s + 1;
    while (e < sectorCount && dirty[e]) e++;
    addSpan(s * SECTOR, Math.min(e * SECTOR, outSize));
    s = e;
  }
  const totalRunBytes = runs.reduce((sum, [a, b]) => sum + (b - a), 0) || 1;

  // 3. Unchanged parts come straight from the user's file; each run is read,
  //    patched and kept as its own small Blob.
  const parts = [];
  const pushOriginal = (start, end) => {
    if (end <= start) return;
    if (start < size) parts.push(file.slice(start, Math.min(end, size)));
    if (end > size) parts.push(new Blob([new Uint8Array(end - Math.max(start, size))]));
  };

  const orders = patches.map((patch) => (patch.sorted ? null : sortedOrder(patch)));
  const cursors = patches.map(() => 0);
  let done = 0;
  let previousEnd = 0;

  for (const [start, end] of runs) {
    throwIfAborted(signal);
    pushOriginal(previousEnd, start);

    const buffer = new Uint8Array(end - start);
    if (start < size) {
      buffer.set(new Uint8Array(await file.slice(start, Math.min(end, size)).arrayBuffer()));
    }

    patches.forEach((patch, n) => {
      const order = orders[n];
      const { offsets, lengths, dataAt, bytes } = patch;
      const at = (k) => (order ? order[k] : k);
      let cursor = cursors[n];
      while (cursor < patch.count && offsets[at(cursor)] + lengths[at(cursor)] <= start) cursor++;
      cursors[n] = cursor;

      const hits = [];
      for (let k = cursor; k < patch.count; k++) {
        const r = at(k);
        if (offsets[r] >= end) break;
        if (lengths[r] && offsets[r] + lengths[r] > start) hits.push(r);
      }
      // Same order as in the file, so overlapping records end like ApplyPPF leaves them.
      if (order) hits.sort((a, b) => a - b);

      for (const r of hits) {
        const from = Math.max(offsets[r], start);
        const to = Math.min(offsets[r] + lengths[r], end);
        const src = dataAt[r] + (from - offsets[r]);
        buffer.set(bytes.subarray(src, src + (to - from)), from - start);
      }
    });

    parts.push(new Blob([buffer]));
    previousEnd = end;
    done += end - start;
    onProgress?.(done / totalRunBytes);
  }
  pushOriginal(previousEnd, outSize);
  onProgress?.(1);

  return new Blob(parts, { type: "application/octet-stream" });
}

// Downloaded patches stay in memory while the page is open, so applying again
// with other options does not download them again.
const downloads = new Map();

/** Downloads a patch file. `onProgress(fraction)`; `expectedSize` is used when the server sends no length. */
export function downloadPatch(url, { onProgress, signal, expectedSize } = {}) {
  if (!downloads.has(url)) {
    const job = fetchBytes(url, { onProgress, signal, expectedSize });
    downloads.set(url, job);
    job.catch(() => downloads.delete(url));
    return job;
  }
  onProgress?.(1);
  return downloads.get(url);
}

async function fetchBytes(url, { onProgress, signal, expectedSize }) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new PpfError("Não foi possível baixar o patch. Verifique sua conexão e tente de novo.");
  }
  if (!response.ok) {
    throw new PpfError(`Não foi possível baixar o patch (erro ${response.status}).`);
  }
  const total = Number(response.headers.get("content-length")) || expectedSize || 0;
  if (!response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.(1);
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) onProgress?.(Math.min(1, received / total));
  }
  const bytes = new Uint8Array(received);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  onProgress?.(1);
  return bytes;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  const units = ["bytes", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : unit === 3 ? 2 : 1;
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: digits })} ${units[unit]}`;
}
