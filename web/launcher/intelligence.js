(() => {
  const S = globalThis.LauncherSocial;
  const { core } = S;
  const { h } = S.ui.helpers;
  const encoder = new TextEncoder();
  let owner = null;
  let panel = null;

  async function readReply(response, onText) {
    if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
      throw new Error("The Intelligence server did not send a chat stream.");
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let truncated = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) throw new Error("The Intelligence connection ended before the answer finished.");
        buffer += value;

        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") return truncated;
          if (!data) continue;
          const event = JSON.parse(data);
          if (event.error) throw new Error("The Intelligence server could not finish this answer.");
          const choice = event.choices?.[0];
          if (choice?.finish_reason === "length") truncated = true;
          if (typeof choice?.delta?.content === "string") onText(choice.delta.content);
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  function chat() {
    const messages = [];
    const thread = h("div.lx-ai-thread", { role: "log", "aria-label": "Conversation" });
    const draft = h("textarea.ls-input", { rows: 3, maxLength: 2400, placeholder: "Ask anything", "aria-label": "Your message" });
    const status = h("p.ls-sub.lx-ai-status", { role: "status" });
    const send = h("button.ls-btn", { type: "submit", text: "Send", disabled: true });
    const fresh = h("button.ls-btn.grey", { type: "button", text: "New chat", disabled: true });
    const stop = h("button.ls-btn.grey", { type: "button", text: "Stop", hidden: true });
    const form = h("form.lx-ai-form", null, draft, h("div.lx-ai-actions", null, status, stop, send));
    let request = null;
    const cancel = () => request?.abort();
    stop.addEventListener("click", cancel);

    function buttons() {
      send.disabled = !!request || !draft.value.trim();
      send.hidden = !!request;
      stop.hidden = !request;
      fresh.disabled = !!request || !messages.length;
      form.setAttribute("aria-busy", String(!!request));
    }
    function paint() {
      thread.replaceChildren(...messages.map(({ role, content }) =>
        h("article.lx-ai-message" + (role === "user" ? ".mine" : ""), null,
          h("b", { text: role === "user" ? "You" : "Intelligence" }),
          h("div.lx-ai-text", { text: content }))));
      thread.hidden = !messages.length;
      thread.scrollTop = thread.scrollHeight;
      buttons();
    }
    function sendContext() {
      const context = messages.slice(-13);
      const bytes = ({ content }) => encoder.encode(content).length;
      let total = context.reduce((size, message) => size + bytes(message), 0);
      while (context.length > 1 && total > 4800) {
        total -= bytes(context.shift()) + bytes(context.shift());
      }
      return context;
    }

    draft.addEventListener("input", buttons);
    draft.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      form.requestSubmit();
    });
    fresh.addEventListener("click", () => {
      messages.length = 0;
      status.textContent = "";
      draft.value = "";
      paint();
      draft.focus();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const content = draft.value.trim();
      if (request || !content) return;
      if (encoder.encode(content).length > 4800) {
        status.textContent = "Your message is too long. Shorten it and try again.";
        return;
      }

      const active = request = new AbortController();
      draft.value = "";
      messages.push({ role: "user", content });
      status.textContent = "Intelligence is thinking…";
      paint();
      let answer = "";
      let answerText = null;
      try {
        const result = await core.api("intelligence_chat", { messages: sendContext() }, {
          quiet: true,
          stream: true,
          signal: active.signal,
        });
        const truncated = await readReply(result, (delta) => {
          if (!delta) return;
          if (!answerText) {
            answerText = h("div.lx-ai-text");
            thread.append(h("article.lx-ai-message", null, h("b", { text: "Intelligence" }), answerText));
            status.textContent = "";
          }
          answer += delta;
          answerText.append(delta);
          thread.scrollTop = thread.scrollHeight;
        });
        if (!answer.trim()) throw new Error("The model did not finish an answer. Try a shorter question.");
        status.textContent = truncated ? "The answer reached its length limit. Ask a follow-up to continue." : "";
      } catch (error) {
        status.textContent = active.signal.aborted ? "Stopped." : error.message;
      } finally {
        if (answer.trim()) {
          messages.push({ role: "assistant", content: answer });
        } else {
          messages.pop();
          if (!draft.value) draft.value = content;
        }
        request = null;
        paint();
      }
    });

    return {
      element: h("section.lx-ai.lx-group", null,
        h("div.lx-ai-head", null, h("h2", { text: "Intelligence" }), fresh),
        thread, form),
      cancel,
    };
  }

  function mount(slot, user) {
    if (owner !== user) {
      panel?.cancel();
      panel = null;
      owner = user;
    }
    if (!slot || !user) return;
    panel ||= chat();
    if (panel.element.parentNode !== slot) slot.replaceChildren(panel.element);
  }

  S.intelligence = { mount };
})();

