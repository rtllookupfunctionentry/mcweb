import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../web/launcher/stream-input.js", import.meta.url), "utf8");

function viewer(separateKeys) {
  class Channel extends EventTarget {
    readyState = "open";
    bufferedAmount = 0;
    sent = [];
    send(data) { this.sent.push(JSON.parse(data)); }
  }
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hasFocus: () => true });
  const surface = Object.assign(new EventTarget(), {
    classList: { add() {}, remove() {} },
    focus() { document.activeElement = this; },
    removeAttribute() {},
  });
  const context = { LauncherSocial: {}, window, document, navigator: {}, AbortController,
    setInterval() {}, clearInterval() {}, cancelAnimationFrame() {} };
  runInNewContext(source, context);
  const control = new Channel();
  const keyboard = separateKeys ? new Channel() : null;
  const stop = context.LauncherSocial.streamInput.controller(
    surface, {}, control, () => {}, null, null, keyboard,
  );
  const tap = (code) => {
    surface.dispatchEvent(Object.assign(new Event("keydown"), { code }));
    window.dispatchEvent(Object.assign(new Event("keyup"), { code }));
  };
  const activate = () => (keyboard || control).dispatchEvent(new MessageEvent("message", { data: "active-direct" }));
  return { control, keyboard, tap, activate, stop, cancel: () => surface.dispatchEvent(new Event("pointercancel")) };
}

const tap = (code) => [{ t: "key", code, down: true }, { t: "key", code, down: false }];

test("dedicated keyboard sends quick taps behind its heartbeat before the reply arrives", () => {
  const session = viewer(true);
  try {
    session.control.bufferedAmount = 32_000;
    session.tap("KeyA");
    assert.deepEqual(session.keyboard.sent, [{ t: "keep", v: 2 }, ...tap("KeyA")]);
    assert.deepEqual(session.control.sent, []);
    session.activate();
    assert.equal(session.keyboard.sent.length, 3);
  } finally {
    session.stop();
  }
  assert.deepEqual(session.keyboard.sent.at(-1), { t: "release" });
});

test("shared-channel fallback preserves taps made before control is ready", () => {
  const session = viewer(false);
  try {
    session.tap("KeyA");
    session.tap("KeyB");
    assert.deepEqual(session.control.sent, [{ t: "keep", v: 2 }]);
    session.activate();
    assert.deepEqual(session.control.sent.slice(1), [...tap("KeyA"), ...tap("KeyB")]);
  } finally {
    session.stop();
  }
});

test("typing resumes immediately after pointer cancellation while the surface is focused", () => {
  const session = viewer(true);
  try {
    session.activate();
    session.cancel();
    session.tap("KeyA");
    assert.deepEqual(session.keyboard.sent.slice(1), [
      { t: "release" }, { t: "keep", v: 2 }, ...tap("KeyA"),
    ]);
  } finally {
    session.stop();
  }
});
