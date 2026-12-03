// Lists the largest function bodies of a wasm module and fails when one is
// past V8's per-function limit (7,654,321 bytes). An image with such a
// function builds fine but the browser refuses to instantiate it, so check it
// here instead of on the device.
//
//   node tools/wasm-function-sizes.mjs [file.wasm] [--top N]
//
// Names come from the `name` section when the build kept one
// (-PgraalDebugNames=true); otherwise functions are listed by index.
import { readFileSync } from "node:fs";

export const V8_MAX_FUNCTION_BYTES = 7_654_321;

function leb(bytes, offset) {
  let result = 0;
  let shift = 0;
  let byte;
  do {
    byte = bytes[offset++];
    result += (byte & 0x7f) * 2 ** shift;
    shift += 7;
  } while (byte & 0x80);
  return [result, offset];
}

/** [{ index, size }] for every defined function, plus names when present. */
export function functionSizes(bytes) {
  if (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error("not a wasm module");
  }
  let offset = 8;
  let imported = 0;
  const functions = [];
  const names = new Map();
  while (offset < bytes.length) {
    const id = bytes[offset++];
    let size;
    [size, offset] = leb(bytes, offset);
    const end = offset + size;
    if (id === 2) {
      // Imports: count imported functions so indices match the name section.
      let count;
      let at = offset;
      [count, at] = leb(bytes, at);
      for (let i = 0; i < count; i++) {
        let length;
        [length, at] = leb(bytes, at); at += length; // module
        [length, at] = leb(bytes, at); at += length; // field
        const kind = bytes[at++];
        if (kind === 0) { imported++; [, at] = leb(bytes, at); }
        else if (kind === 1) { at++; const flags = bytes[at++]; [, at] = leb(bytes, at); if (flags & 1) [, at] = leb(bytes, at); }
        else if (kind === 2) { const flags = bytes[at++]; [, at] = leb(bytes, at); if (flags & 1) [, at] = leb(bytes, at); }
        else if (kind === 3) { at++; at++; }
        else if (kind === 4) { at++; [, at] = leb(bytes, at); }
        else throw new Error(`unknown import kind ${kind}`);
      }
    } else if (id === 10) {
      let count;
      let at = offset;
      [count, at] = leb(bytes, at);
      for (let i = 0; i < count; i++) {
        let body;
        [body, at] = leb(bytes, at);
        functions.push({ index: imported + i, size: body });
        at += body;
      }
    } else if (id === 0) {
      let length;
      let at = offset;
      [length, at] = leb(bytes, at);
      const name = new TextDecoder().decode(bytes.subarray(at, at + length));
      at += length;
      if (name === "name") {
        while (at < end) {
          const sub = bytes[at++];
          let subSize;
          [subSize, at] = leb(bytes, at);
          const subEnd = at + subSize;
          if (sub === 1) {
            let count;
            [count, at] = leb(bytes, at);
            for (let i = 0; i < count; i++) {
              let index;
              let nameLength;
              [index, at] = leb(bytes, at);
              [nameLength, at] = leb(bytes, at);
              names.set(index, new TextDecoder().decode(bytes.subarray(at, at + nameLength)));
              at += nameLength;
            }
          }
          at = subEnd;
        }
      }
    }
    offset = end;
  }
  for (const entry of functions) entry.name = names.get(entry.index) ?? null;
  return functions;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const args = process.argv.slice(2);
  const topAt = args.indexOf("--top");
  const top = topAt >= 0 ? Number(args[topAt + 1]) : 15;
  const file = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--top")
    ?? "dist/build/graal/minecraft-client.js.wasm";
  const functions = functionSizes(readFileSync(file));
  functions.sort((a, b) => b.size - a.size);
  const total = functions.reduce((sum, f) => sum + f.size, 0);
  console.log(`${file}: ${functions.length} functions, ${(total / 1048576).toFixed(1)} MiB of code`);
  for (const f of functions.slice(0, top)) {
    const flag = f.size > V8_MAX_FUNCTION_BYTES ? "  OVER V8 LIMIT" : "";
    console.log(`${String(f.size).padStart(10)}  #${f.index}${f.name ? "  " + f.name : ""}${flag}`);
  }
  const over = functions.filter((f) => f.size > V8_MAX_FUNCTION_BYTES);
  if (over.length > 0) {
    console.error(`${over.length} function(s) exceed V8's ${V8_MAX_FUNCTION_BYTES}-byte limit; the browser will refuse this image.`);
    process.exit(1);
  }
}
