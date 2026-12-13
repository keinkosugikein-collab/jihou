import type { APIRoute } from 'astro';
import { getSlugs, pagePath } from '../data';
import { languages } from '../i18n';

export const GET: APIRoute = ({ site }) => {
  const urls = languages.flatMap((lang) =>
    getSlugs(lang).map((slug) => `  <url><loc>${new URL(pagePath(lang, slug), site).href}</loc></url>`),
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
  );
};
