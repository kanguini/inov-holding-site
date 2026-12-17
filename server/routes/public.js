// Public API: content for the site + form submissions (contact + applications).
import { Router } from 'express';
import { q, getSetting } from '../db.js';
import { shapePublication, shapeCompany, shapePosition } from '../shape.js';
import fs from 'fs';
import { uploadCv, uploadNone, isPdfFile } from '../upload.js';
import { notify } from '../email.js';
import { rateLimit } from '../security.js';

const router = Router();

const clean = (v, max = 5000) => String(v == null ? '' : v).trim().slice(0, max);
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
// Bot trap: hidden form field that real users never fill.
const isBot = (b) => String((b || {}).company_website || '').trim() !== '';
// Cap form submissions per IP.
const formLimit = rateLimit({ windowMs: 60_000, max: 5 });
const PAINEL_URL = process.env.PAINEL_URL || 'https://painel.inovholding.com/admin';
const ou = (v) => v || '(não indicado)';

// Single bootstrap call the frontend uses to populate window.INOV.
router.get('/content', async (req, res) => {
  try {
    const [pubs, comps, pos, media] = await Promise.all([
      q("SELECT * FROM publications WHERE status = 'published' ORDER BY pdate DESC, id DESC"),
      q('SELECT * FROM companies ORDER BY sort_order ASC, id ASC'),
      q("SELECT * FROM positions WHERE status = 'open' ORDER BY sort_order ASC, id ASC"),
      getSetting('media'),
    ]);
    res.json({
      media: media || { cover: null, sectors: { infrastructure: null, finance: null, creative: null } },
      companies: comps.map(shapeCompany),
      publications: pubs.map(shapePublication),
      positions: pos.map(shapePosition),
    });
  } catch (err) {
    console.error('[api] /content', err);
    res.status(500).json({ error: 'server_error' });
  }
});

// Contact message (browser submits as multipart FormData).
router.post('/messages', formLimit, uploadNone, async (req, res) => {
  try {
    const b = req.body || {};
    if (isBot(b)) return res.json({ ok: true });
    const name = clean(b.name, 200);
    const email = clean(b.email, 200);
    const message = clean(b.message, 5000);
    if (!name || !isEmail(email) || !message) return res.status(400).json({ error: 'invalid_input' });
    await q(
      'INSERT INTO messages (name, email, organisation, subject, message) VALUES (?,?,?,?,?)',
      [name, email, clean(b.organisation, 200), clean(b.subject, 200), message]
    );
    notify(`Nova mensagem do site: ${name}`, [
      'Chegou uma nova mensagem pelo formulário de contacto de inovholding.com.',
      '',
      `Nome: ${name}`,
      `E-mail: ${email}`,
      `Organização: ${ou(clean(b.organisation, 200))}`,
      `Assunto: ${ou(clean(b.subject, 200))}`,
      '',
      message,
      '',
      `Ver no painel: ${PAINEL_URL}`,
      'Pode responder directamente a este e-mail.',
    ], { replyTo: email });
    res.json({ ok: true });
  } catch (err) {
    console.error('[api] /messages', err);
    res.status(500).json({ error: 'server_error' });
  }
});

// Job application: CV em PDF obrigatório; uma só candidatura por e-mail e vaga.
router.post('/applications', formLimit, (req, res) => {
  uploadCv.single('cv')(req, res, async (uploadErr) => {
    if (uploadErr) {
      const code = uploadErr.message === 'invalid_file_type' ? 'invalid_file_type' : 'upload_error';
      return res.status(400).json({ error: code });
    }
    // Um CV recusado não fica guardado na pasta privada.
    const discard = () => { if (req.file) fs.unlink(req.file.path, () => {}); };
    try {
      const b = req.body || {};
      if (isBot(b)) { discard(); return res.json({ ok: true }); }
      const name = clean(b.name, 200);
      const email = clean(b.email, 200);
      const message = clean(b.message, 5000);
      if (!name || !isEmail(email) || !message) { discard(); return res.status(400).json({ error: 'invalid_input' }); }
      if (!req.file) return res.status(400).json({ error: 'cv_required' });
      if (!isPdfFile(req.file.path)) { discard(); return res.status(400).json({ error: 'invalid_file_type' }); }
      // A mesma vaga tem um título em inglês e outro em português: o site envia os dois.
      const position = clean(b.position, 300);
      const titulos = [...new Set([position, clean(b.position_alt, 300)].map(t => t.toLowerCase()))];
      const repetida = await q(
        `SELECT id FROM applications WHERE LOWER(TRIM(email)) = ? AND LOWER(TRIM(COALESCE(position, ''))) IN (${titulos.map(() => '?').join(',')}) LIMIT 1`,
        [email.toLowerCase(), ...titulos]
      );
      if (repetida.length) { discard(); return res.status(409).json({ error: 'duplicate_application' }); }
      const cv = req.file.filename; // nome na pasta privada CV_DIR
      await q(
        'INSERT INTO applications (name, email, position, link, message, cv) VALUES (?,?,?,?,?,?)',
        [name, email, position, clean(b.link, 500), message, cv]
      );
      notify(`Nova candidatura: ${clean(b.position, 300) || 'candidatura espontânea'} (${name})`, [
        'Chegou uma nova candidatura pela página de Carreiras de inovholding.com.',
        '',
        `Nome: ${name}`,
        `E-mail: ${email}`,
        `Vaga: ${ou(clean(b.position, 300)) === '(não indicado)' ? 'candidatura espontânea' : clean(b.position, 300)}`,
        `Portefólio / LinkedIn: ${ou(clean(b.link, 500))}`,
        'CV: enviado (veja no painel)',
        '',
        message,
        '',
        `Ver no painel: ${PAINEL_URL}`,
        'Pode responder directamente a este e-mail.',
      ], { replyTo: email });
      res.json({ ok: true });
    } catch (err) {
      console.error('[api] /applications', err);
      res.status(500).json({ error: 'server_error' });
    }
  });
});

export default router;
