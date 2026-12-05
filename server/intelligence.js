import { hasDonorTag, NAMETAGS_KEY, parseTags } from "./nametags.js";
import { fail } from "./util.js";

const MODEL = "qwen4-35b-a3b";
const encoder = new TextEncoder();
async function intelligenceAllowed(db, userId) {
  const [definitions, assignments] = await db.batch([
    db.prepare("SELECT v FROM settings WHERE k = ?").bind(NAMETAGS_KEY),
    db.prepare("SELECT tag_id FROM name_tags WHERE user_id = ?").bind(userId),
  ]);
  return hasDonorTag(parseTags(definitions.results[0]?.v), assignments.results.map(({ tag_id }) => tag_id));
}

function chatMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 13 || messages.length % 2 === 0) return null;
  let size = 0;
  const chat = [];
  for (const [index, message] of messages.entries()) {
    const role = index % 2 === 0 ? "user" : "assistant";
    if (message?.role !== role || typeof message.content !== "string") return null;
    const content = message.content.trim();
    if (!content || content.length > 4800) return null;
    size += encoder.encode(content).length;
    if (size > 4800) return null;
    chat.push({ role, content });
  }
  return chat;
}

function laptopEndpoint(env) {
  const key = env.INTELLIGENCE_API_KEY?.trim();
  const accessId = env.INTELLIGENCE_ACCESS_CLIENT_ID?.trim();
  const accessSecret = env.INTELLIGENCE_ACCESS_CLIENT_SECRET?.trim();
  if (!key || !/^[A-Za-z0-9._~-]{24,256}$/.test(key) || !!accessId !== !!accessSecret) return null;

  let url;
  try { url = new URL(env.INTELLIGENCE_ORIGIN); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;

  const headers = {
    "content-type": "application/json",
    accept: "text/event-stream",
    authorization: "Bearer " + key,
  };
  if (accessId) {
    headers["CF-Access-Client-Id"] = accessId;
    headers["CF-Access-Client-Secret"] = accessSecret;
  }
  return { url: new URL("/v1/chat/completions", url), headers };
}

export const intelligenceRoutes = {
  async intelligence_chat(c, body) {
    if (!(await intelligenceAllowed(c.db, c.user.id))) return fail("Intelligence is available to donors.", 403);
    const messages = chatMessages(body.messages);
    if (!messages) return fail("Send a message and a shorter conversation.");

    const laptop = laptopEndpoint(c.env);
    if (!laptop) return fail("The Intelligence server is not set up yet.", 503);

    try {
      const response = await fetch(laptop.url, {
        method: "POST",
        headers: laptop.headers,
        redirect: "error",
        signal: AbortSignal.timeout(240_000),
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: "system", content: "You are Intelligence, a general-purpose AI assistant on MC-Web. Help with the user's question clearly. Be honest about uncertainty and your lack of access to live information or their account." },
            ...messages,
          ],
          stream: true,
          max_tokens: 768,
        }),
      });
      const type = response.headers.get("content-type") || "";
      if (!response.ok || !response.body || !/^text\/event-stream(?:[;\s]|$)/i.test(type)) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 429) return fail("The Intelligence server is busy. Try again in a moment.", 503);
        return fail("The Intelligence server is unavailable. Try again later.", 503);
      }
      return new Response(response.body, {
        headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform" },
      });
    } catch {
      return fail("Could not reach the Intelligence server. Try again later.", 503);
    }
  },
};
