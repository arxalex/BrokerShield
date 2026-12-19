# BrokerShield Landing Page (GitHub Pages)

Standalone static website inside `/landing` — zero build step required.

## Contents

- `index.html` — Semantic landing page with OpenGraph, Twitter Card, and Schema.org JSON-LD (`SoftwareApplication` + `FAQPage`)
- `styles.css` — Responsive monochrome stylesheet
- `script.js` — Deployment tab switcher, copy-to-clipboard button, mobile menu toggle
- `assets/` — Self-contained generated images (`hero-homelab.jpg`, `og-cover.jpg`, `local-vault.jpg`, `homelab-stack.jpg`)
- `favicon.svg` — Vector shield icon
- `robots.txt` — Search and AI crawler permissions
- `sitemap.xml` — XML sitemap for GitHub Pages
- `llms.txt` & `llms-full.txt` — Structured project docs for AI search engines

## Deploying to GitHub Pages

1. All canonical URLs, sitemap entries, `robots.txt`, `llms.txt`, and GHCR image references are configured for `https://github.com/arxalex/BrokerShield` and `https://apps.arxalex.com/BrokerShield/`. No `CNAME` file is included inside `/landing` so it inherits your account-level `apps.arxalex.com` GitHub Pages domain cleanly.
2. In your GitHub repository, go to **Settings → Pages** and set **Source** to **Deploy from a branch**, selecting `gh-pages` / `(root)`.
3. Push to `main` (or run the **Publish Landing Page to gh-pages** workflow manually). `.github/workflows/pages.yml` pushes `./landing` directly to the `gh-pages` branch.
