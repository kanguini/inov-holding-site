// INOV Holding — Express server.
// Serves the built frontend (dist/) + admin panel + JSON API and uploaded files.
// On Hostinger: `npm run build` then `npm start` (this file).
import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import { initDbWithRetry, dbReady, dbLastError } from './db.js';
import publicRoutes from './routes/public.js';
import adminRoutes from './routes/admin.js';
import { UPLOAD_DIR } from './upload.js';
import { securityHeaders } from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
// Serve the Vite build if present, otherwise the raw source (dev convenience).
const STATIC = fs.existsSync(path.join(DIST, 'index.html')) ? DIST : ROOT;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Hostinger serves behind a reverse proxy
app.use(securityHeaders);

// Modo painel (painel.inovholding.com): o site público continua estático em
// inovholding.com; esta app serve só o painel e a API dos formulários.
const PANEL_ONLY = String(process.env.PANEL_ONLY || '') === '1';
if (PANEL_ONLY) app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });

// CORS só para os dois formulários públicos, só a partir das origens do site.
const SITE_ORIGINS = String(process.env.SITE_ORIGINS || 'https://inovholding.com,https://www.inovholding.com')
  .split(',').map((s) => s.trim()).filter(Boolean);
app.use(['/api/messages', '/api/applications'], (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && SITE_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// The database comes up asynchronously. Until it does, answer API calls with a
// clear 503 instead of throwing — the public site falls back to its built-in
// content and keeps working.
// A Hostinger adormece e acorda o processo: o primeiro pedido pode chegar antes
// da BD. Espera-se até 8 s em vez de recusar logo, para não perder uma
// candidatura enviada nesse momento.
app.use('/api', async (req, res, next) => {
  for (let waited = 0; !dbReady() && waited < 8000; waited += 100) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (dbReady()) return next();
  res.status(503).json({ error: 'database_unavailable', detail: 'The service is starting up. Try again shortly.' });
});

// API
app.use('/api', publicRoutes);
app.use('/api/admin', adminRoutes);

// Liveness/readiness, so an outage can be diagnosed without shell access.
app.get('/healthz', (req, res) => {
  const err = dbLastError();
  const isProd = process.env.NODE_ENV === 'production';
  res.status(dbReady() ? 200 : 503).json({
    ok: dbReady(),
    db: dbReady() ? 'ready' : 'unavailable',
    // Em produção só o código/nome do erro — a mensagem crua revela caminhos do
    // servidor. O detalhe completo fica nos logs.
    ...(err ? { lastError: isProd ? (err.code || err.name || 'error') : `${err.code || err.name}: ${err.message}` } : {}),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// Uploaded files
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

// Defense-in-depth: block sensitive paths before the static handler, so the
// server code, local DB and secrets are never served even if STATIC falls back
// to the repo root (dist/ missing).
app.use((req, res, next) => {
  if (/\.(sqlite|sqlite-wal|sqlite-shm|env)$|^\/(server|nodejs|node_modules)(\/|$)|(^|\/)\.env/i.test(req.path)) {
    return res.status(404).end();
  }
  next();
});

if (PANEL_ONLY) {
  // Só o painel: admin.html (autónomo, CSS/JS em linha) + favicon.
  app.get(['/', '/admin.html'], (req, res) => res.redirect(302, '/admin'));
  app.get('/admin', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.sendFile(path.join(ROOT, 'admin.html')); });
  // pdf.js para pré-visualizar os CV em PDF (desenha as páginas em canvas; funciona no telemóvel).
  app.use('/pdfjs', express.static(path.join(ROOT, 'pdfjs'), { index: false, maxAge: '7d' }));
  app.get('/favicon.svg', (req, res) => res.sendFile(path.join(ROOT, 'favicon.svg')));
  app.use((req, res) => res.status(404).type('text/plain').send('Não encontrado'));
}

// Static frontend assets
app.use(express.static(STATIC, { index: false, maxAge: '1h' }));

// Admin panel entry
app.get(['/admin', '/admin.html'], (req, res) => {
  res.sendFile(path.join(STATIC, 'admin.html'));
});

// Public site (hash routing -> always serve index.html for non-API GETs)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
  res.sendFile(path.join(STATIC, 'index.html'));
});

const PORT = Number(process.env.PORT || 4321);

// Listen FIRST. Previously the process exited when the database was unreachable
// at boot, which left the reverse proxy with no upstream — a permanent 503 on
// /admin and /api that only a manual restart could clear.
app.listen(PORT, () => {
  console.log(`[inov] server listening on :${PORT} (static: ${STATIC === DIST ? 'dist' : 'src'})`);
  initDbWithRetry({ onReady: () => console.log('[inov] database ready; API live') });
});

// A late failure should be logged, not fatal — the proxy keeps its upstream.
process.on('unhandledRejection', (err) => console.error('[inov] unhandled rejection:', err));
process.on('uncaughtException', (err) => console.error('[inov] uncaught exception:', err));
