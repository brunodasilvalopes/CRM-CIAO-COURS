// Proxy local pour un seul domaine ngrok : /ch/* -> ClickHouse (8123), le reste -> Langfuse (3100).
import http from "node:http";
const PORT = 8090;
http.createServer((req, res) => {
  const toCh = req.url === "/ch" || req.url.startsWith("/ch/") || req.url.startsWith("/ch?");
  const port = toCh ? 8123 : 3100;
  const path = toCh ? req.url.replace(/^\/ch\/?/, "/") : req.url;
  const up = http.request({ host: "127.0.0.1", port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("upstream indisponible"); });
  req.pipe(up);
}).listen(PORT, "127.0.0.1", () => console.log(`proxy sur ${PORT}`));
