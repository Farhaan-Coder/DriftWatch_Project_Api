import http from "node:http";

const VALID_MODES = new Set([
  "200",
  "500",
  "slow",
  "invalid",
  "schema-drift",
  "latency-spike",
]);
let currentMode = process.env.MOCK_TARGET_MODE && VALID_MODES.has(process.env.MOCK_TARGET_MODE)
  ? process.env.MOCK_TARGET_MODE
  : "200";

const port = Number(process.env.PORT || 80);

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/_mode") {
    const next = url.searchParams.get("set");
    if (req.method === "GET" && next && VALID_MODES.has(next)) {
      currentMode = next;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ mode: currentMode }));
      return;
    }

    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        try {
          const parsed = JSON.parse(body || "{}");
          if (parsed.mode && VALID_MODES.has(parsed.mode)) {
            currentMode = parsed.mode;
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ mode: currentMode }));
            return;
          }
        } catch {
          // ignore
        }
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "mode must be one of: 200, 500, slow, invalid, schema-drift, latency-spike",
          }),
        );
      });
      return;
    }

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ mode: currentMode }));
    return;
  }

  if (url.pathname === "/redirect-private") {
    res.writeHead(302, { Location: "http://127.0.0.1/" });
    res.end();
    return;
  }

  const requestedMode = url.searchParams.get("mode");
  const mode = requestedMode && VALID_MODES.has(requestedMode) ? requestedMode : currentMode;

  if (mode === "500") {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, mode, error: "Simulated upstream 500 failure" }));
    return;
  }

  if (mode === "slow" || mode === "latency-spike") {
    const defaultDelay = mode === "latency-spike" ? 1500 : 2500;
    const delayMs = Math.min(
      35_000,
      Math.max(100, Number(url.searchParams.get("delayMs") || defaultDelay)),
    );
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          mode,
          timestamp: new Date().toISOString(),
          user: { id: 1, name: "Ada Lovelace" },
          items: [{ id: 1, status: "active" }],
        }),
      );
    }, delayMs);
    return;
  }

  if (mode === "invalid") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{invalid-json-response");
    return;
  }

  if (mode === "schema-drift") {
    // Removes `items` (missing), changes `user.id` integer -> string (type_changed), adds `extraField` (added)
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        mode: "schema-drift",
        timestamp: new Date().toISOString(),
        user: { id: "usr-001", name: "Ada Lovelace" },
        extraField: "unexpected-addition",
      }),
    );
    return;
  }

  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      ok: true,
      mode: "200",
      timestamp: new Date().toISOString(),
      user: { id: 1, name: "Ada Lovelace" },
      items: [{ id: 1, status: "active" }],
    }),
  );
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[mock-target] listening on port ${port} (initial mode=${currentMode})`);
});
