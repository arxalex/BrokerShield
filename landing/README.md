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

## Before Deploying to GitHub Pages

1. Replace `https://example.github.io/brokershield` with your live GitHub Pages URL in:
   - `landing/index.html` (`canonical`, `og:url`, `og:image`, `twitter:image`, JSON-LD `url`)
   - `landing/robots.txt` (`Sitemap:`)
   - `landing/sitemap.xml` (`<loc>`)
   - `landing/llms.txt`
   - `landing/llms-full.txt`
2. In your GitHub repository, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to `main` (or run the **Deploy Landing Page to GitHub Pages** workflow manually). `.github/workflows/pages.yml` publishes `./landing` directly.
