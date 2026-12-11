# Web UI & Nginx Reverse Proxy (Container 2)

This directory contains the **React + Vite (TypeScript)** administrator dashboard and the **Nginx** reverse-proxy configuration.

- **Build Stage (`node:20-alpine`):** Compiles the React SPA into static assets (`/app/dist`).
- **Runtime Stage (`nginx:alpine`):** Serves the static dashboard on port `80` and reverse-proxies `/equipment` and `/health` requests to the internal `equipment-api` container (`http://equipment-api:3000`) over the private Docker bridge network.

## Local Development

```bash
npm install
npm run dev
```

`vite.config.ts` proxies `/equipment` and `/health` to `http://localhost:3000` during local development.
