# HAL 2000

A static 1980s-style AI terminal backed by a tiny Bun server. The UI asks questions; the server calls whichever AI provider is configured and compresses the response into a small decision packet: `YES`, `NO`, or `UNKNOWN`.

## Run

```bash
cp .env.example .env
bun run dev
```

Open `http://localhost:3000`.

For the public server target:

```bash
HOST=0.0.0.0 PORT=9000 bun server.js
```

## Providers

Set `PROVIDER=auto` to use the first configured provider, or force one of:

- `openai`
- `anthropic`
- `google`

The server reads these keys:

- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `GEMINI_API_KEY`

If no provider key is available, HAL falls back to a local heuristic so the site remains usable.

## GitHub Pages

GitHub Pages deploys the static site from `public/` using `.github/workflows/pages.yml`.

The browser endpoint is configured in `public/config.js`:

```js
window.HAL_CONFIG = {
  apiBaseUrl: "http://64.23.189.72:9000"
};
```

Important browser restriction: GitHub Pages is served over HTTPS. Most browsers block HTTPS pages from calling a plain HTTP API as mixed active content. For the hosted Pages site to call the server reliably, put the Bun server behind HTTPS, for example `https://api.your-domain.com`, then update `public/config.js`.

The server already sends permissive CORS headers for `POST /api/ask` and `OPTIONS` preflight.

## Shape

- `public/` is static HTML, CSS, and browser JavaScript.
- `server.js` serves static assets and exposes `POST /api/ask`.
- Provider adapters normalize OpenAI, Anthropic, and Gemini into the same response shape.
