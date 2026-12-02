import express from 'express';
import { asyncRoute, rateLimit } from '../lib/http.js';
import { getQuoteDataByToken } from '../lib/quote-data.js';
import { getSettings } from '../lib/settings.js';
import { renderQuoteHtml, buildQuotePdf } from '../lib/quote-document.js';

const quoteLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  keyFn: (req) => `quote:${req.ip}`,
  message: 'Too many quotation requests. Please try again in a minute.'
});

function notFoundPage() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Quotation not found</title><meta name="robots" content="noindex">
<style>
  :root{color-scheme:light}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f4fb;color:#241f36;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;padding:24px}
  .card{background:#fff;border:1px solid #e8e3f2;border-radius:18px;max-width:430px;padding:36px 32px;text-align:center;box-shadow:0 18px 50px rgba(44,24,90,.08)}
  h1{font-size:22px;margin:0 0 8px}
  p{color:#6f6885;line-height:1.6;font-size:14px;margin:0}
  .dot{width:46px;height:46px;border-radius:14px;background:#7c3aed;display:grid;place-items:center;margin:0 auto 18px;color:#fff;font-weight:700;font-size:20px}
</style></head>
<body><main class="card"><div class="dot">!</div><h1>Quotation not found</h1><p>This quotation link is invalid or has been replaced. Please contact us and we will share an updated quotation.</p></main></body></html>`;
}

/* Public sign-in branding (mounted at /api/public). */
const apiPublicRouter = express.Router();
apiPublicRouter.get(
  '/brand',
  asyncRoute(async (_req, res) => {
    const settings = await getSettings();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      brand: {
        name: settings.business.name,
        owner_name: settings.business.owner_name,
        tagline: settings.business.tagline,
        accent: settings.business.accent,
        email: settings.business.email,
        phone: settings.business.phone,
        website: settings.business.website
      }
    });
  })
);

/* Client-facing quotation pages (mounted at the site root). */
const quoteRouter = express.Router();

quoteRouter.get(
  '/q/:token',
  quoteLimiter,
  asyncRoute(async (req, res) => {
    const data = await getQuoteDataByToken(req.params.token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!data) return res.status(404).type('html').send(notFoundPage());
    data.pdfUrl = `/q/${encodeURIComponent(data.quoteToken)}/pdf`;
    res.type('html').send(renderQuoteHtml(data));
  })
);

quoteRouter.get(
  '/q/:token/pdf',
  quoteLimiter,
  asyncRoute(async (req, res) => {
    const data = await getQuoteDataByToken(req.params.token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!data) return res.status(404).json({ error: { code: 'not_found', message: 'Quotation not found.' } });
    data.pdfUrl = `/q/${encodeURIComponent(data.quoteToken)}/pdf`;
    const pdf = await buildQuotePdf(data);
    const filename = `Quotation-${String(data.quoteNumber || 'quote').replace(/[^a-z0-9-]+/gi, '-')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Content-Length', pdf.length);
    res.send(pdf);
  })
);

export { apiPublicRouter, quoteRouter };
