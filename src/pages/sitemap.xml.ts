import type { APIRoute } from "astro";

/** Le plan du site : chaque page `.astro` de ce dossier, à son adresse principale. */
const paths = Object.keys(import.meta.glob("./**/*.astro"))
  .map((file) => file.replace(/^\.\/|\.astro$/g, "").replace(/(^|\/)index$/, "$1"))
  .map((path) => (path === "" || path.endsWith("/") ? `/${path}` : `/${path}/`))
  .sort();

export const GET: APIRoute = ({ site }) =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${new URL(path, site).href}</loc></url>`).join("\n")}
</urlset>
`,
    { headers: { "Content-Type": "application/xml" } },
  );
