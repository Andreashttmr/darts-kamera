// Kleiner statischer Webserver ohne Abhängigkeiten.
//   node tools/serve.mjs                -> http://localhost:8080 (Kamera nur auf localhost erlaubt)
//   node tools/serve.mjs --https        -> https://<IP>:8443 mit Zertifikat aus certs/cert.pem + certs/key.pem
//                                          (z. B. mit mkcert erzeugt, siehe ANLEITUNG.md)
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const useHttps = process.argv.includes('--https');
const port = Number(process.env.PORT || (useHttps ? 8443 : 8080));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8' };

function handler(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || p.includes('/certs/') || p.includes('/node_modules/')) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Nicht gefunden'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = useHttps
  ? https.createServer({ cert: fs.readFileSync(path.join(root, 'certs/cert.pem')), key: fs.readFileSync(path.join(root, 'certs/key.pem')) }, handler)
  : http.createServer(handler);
server.listen(port, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`Darts-App läuft:`);
  console.log(`  ${useHttps ? 'https' : 'http'}://localhost:${port}`);
  for (const ip of ips) console.log(`  ${useHttps ? 'https' : 'http'}://${ip}:${port}`);
});
