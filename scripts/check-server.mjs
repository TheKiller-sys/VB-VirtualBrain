// scripts/check-server.mjs — arranque en PUERTO LIBRE + health check.
// Uso: node scripts/check-server.mjs [puerto]
// Elige un puerto libre entre 3900-3999 si no se pasa uno.
import net from 'node:net';

function tryPort(p) {
    return new Promise((resolve) => {
        const s = net.createServer();
        s.once('error', () => resolve(false));
        s.once('listening', () => s.close(() => resolve(true)));
        s.listen(p, '127.0.0.1');
    });
}

let port = Number(process.argv[2] || 0);
if (!port) {
    for (let p = 3900; p < 4000; p++) {
        if (await tryPort(p)) { port = p; break; }
    }
}
if (!port) { console.error('❌ no hay puerto libre en 3900-3999'); process.exit(1); }

process.env.PORT = String(port);
console.log(`▶ arrancando server.js en puerto ${port}`);

await import('../server.js');

const t0 = Date.now();
let ok = false, body = null;
while (Date.now() - t0 < 60000) {
    try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`);
        body = await r.json().catch(() => null);
        if (r.ok) { ok = true; break; }
    } catch (_) { /* aún arrancando */ }
    await new Promise(r => setTimeout(r, 1000));
}

console.log(ok ? `✅ server vivo en http://127.0.0.1:${port}` : `❌ server NO respondió en ${port}`);
if (body) console.log('health:', JSON.stringify(body).slice(0, 600));
process.exit(ok ? 0 : 1);
