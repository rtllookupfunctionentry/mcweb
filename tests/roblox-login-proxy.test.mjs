import assert from "node:assert/strict";
import { test } from "node:test";
import { viaProxy } from "../server/wisp.js";

// A fake connect(): records where it went and what was written, answers with `reply`.
function fakeConnect(reply) {
  const seen = { written: [] };
  const connect = (addr, opts) => {
    Object.assign(seen, { addr, opts });
    const readable = new ReadableStream({ start(c) { for (const r of reply) c.enqueue(new TextEncoder().encode(r)); c.close(); } });
    const writable = new WritableStream({ write(chunk) { seen.written.push(new TextDecoder().decode(chunk)); } });
    return { readable, writable, close() {} };
  };
  return { connect, seen };
}

test("the sign-in proxy: TLS to it, CONNECT with its login, then the stream's bytes", async () => {
  const { connect, seen } = fakeConnect(["HTTP/1.1 200 Connection established\r\n\r\nhel", "lo"]);
  const s = viaProxy(connect, "https://us%40er:p%3Ass@proxy.example:1001")({ hostname: "www.roblox.com", port: 443 });
  const w = s.writable.getWriter();
  await w.write(new TextEncoder().encode("tls hello"));
  await s.opened;
  assert.deepEqual(seen.addr, { hostname: "proxy.example", port: 1001 });
  assert.equal(seen.opts.secureTransport, "on");
  assert.equal(seen.written[0], `CONNECT www.roblox.com:443 HTTP/1.1\r\nHost: www.roblox.com:443\r\nProxy-Authorization: Basic ${btoa("us@er:p:ss")}\r\n\r\n`);
  assert.equal(seen.written[1], "tls hello");
  let got = "";
  for await (const chunk of s.readable) got += new TextDecoder().decode(chunk);
  assert.equal(got, "hello");
});

test("a proxy that refuses fails the stream", async () => {
  const { connect } = fakeConnect(["HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"]);
  const s = viaProxy(connect, "https://a:b@proxy.example")({ hostname: "www.roblox.com", port: 443 });
  await assert.rejects(s.opened, /407/);
});
