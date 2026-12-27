// Runs on Netlify's server. The OpenRouter key is read from an environment variable
// and is never sent to the browser.
const RATE_LIMIT_PER_HOUR = 10;
const hits = new Map(); // per visitor IP; resets when the function restarts

function reply(code, obj){
  return {
    statusCode: code,
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(obj)
  };
}

function overLimit(ip){
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 3600000);
  if (recent.length >= RATE_LIMIT_PER_HOUR) { hits.set(ip, recent); return true; }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

exports.handler = async function(event){
  if (event.httpMethod !== "POST") return reply(405, {error: "Use POST."});

  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return reply(500, {error: "The site has no AI key yet. Add OPENROUTER_API_KEY in Netlify."});

  const ip = (event.headers && event.headers["x-nf-client-connection-ip"]) || "unknown";
  if (overLimit(ip)) return reply(429, {error: "Too many analyses in the last hour. Try again later."});

  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch (e) { return reply(400, {error: "The request was not valid."}); }

  const prompt = String(body.prompt || "");
  if (!prompt) return reply(400, {error: "No transcript was sent."});
  if (prompt.length > 200000) return reply(400, {error: "The transcript is too long."});

  const model = process.env.OPENROUTER_MODEL || "anthropic/claude-haiku-5.5";

  let res, data;
  try {
    res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {"Content-Type": "application/json", "Authorization": "Bearer " + key},
      body: JSON.stringify({model: model, messages: [{role: "user", content: prompt}]})
    });
    data = await res.json().catch(() => null);
  } catch (e) {
    return reply(502, {error: "The server could not reach OpenRouter. Try again."});
  }

  if (!res.ok) {
    const msg = (data && data.error && data.error.message) || ("HTTP " + res.status);
    return reply(502, {error: "OpenRouter said: " + msg});
  }

  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) return reply(502, {error: "OpenRouter returned an empty reply."});

  return reply(200, {text: text});
};