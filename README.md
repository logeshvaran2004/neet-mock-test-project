# NEET Mock Test
Needs Node 22.13+. `npm install && npm run dev`, then open http://localhost:3000.
AI questions: set `ANTHROPIC_API_KEY` (optional `AI_MODEL`) before starting.
The database (neet.db) starts empty. Add PDFs/JSON on the Bank page.
PDF format: numbered questions with options (1)-(4) and selectable text (no OCR; check two-column papers).
JSON: [{"subject","topic","chapter","difficulty","year","type","source","text","options":[4],"answer":0-3,"explanation"}]
seed.json: questions from the RankUp chapterwise PDF (third-party, not checked against NTA keys). Loaded at startup.
Phone/tablet/iPad: keep the app running on the laptop and open the Wi-Fi address it prints.
No login: anyone on your network can use it, so run it only on a trusted Wi-Fi.


## Deploy with Netlify (frontend) + Render (API)

1. Push this project to GitHub.
2. On Render, create a Blueprint from the repository and approve `render.yaml`. This creates the Express API and a persistent disk for SQLite. The Starter service and persistent disk are paid Render resources.
3. In Render, open the `neet-mock-api` service and copy its public URL.
4. In Netlify, import the same GitHub repository as a site. Build command: `npm ci && npm run build`; publish directory: `dist`.
5. In Netlify Site configuration → Environment variables, add `VITE_API_BASE_URL` with the Render URL (for example `https://neet-mock-api.onrender.com`, no trailing slash). Redeploy the site.
6. In Render environment variables, set `FRONTEND_ORIGIN` to `https://neetmock.netlify.app` (or your custom domain, exact origin only). If using AI-generated questions, set `ANTHROPIC_API_KEY` in Render, never in Netlify. Redeploy Render after changing variables.

The API uses Node.js `node:sqlite`, so it requires Node 22.13 or newer. The SQLite file is stored on the Render persistent disk at `/var/data/neet.db`.
