# ObviousTesting

## Deploying to Railway

1. **Create the project.** In Railway, create a new project from this GitHub repo. `railway.json` in the repo root selects the NIXPACKS builder and starts the app with `npm run start`; the healthcheck lives at `/`.
2. **Attach a persistent volume.** SQLite is the datastore, so its file must survive deploys. Attach a Railway volume and mount it at `/data`, then set the environment variable below so the store lands on it:
   - `ORBIT_DB_PATH=/data/orbit.db` — path to the SQLite file. If unset, the app defaults to `data/orbit.db` (relative to the working directory). After the first deploy, seed the store once via `npm run seed:db` (e.g. from a Railway one-off command or locally against the mounted volume).
3. **Set the remaining environment variables:**
   - `ORBIT_ALLOWED_ORIGINS` — optional. Comma-separated hostnames that Server Actions may be invoked from; entries may include a scheme, which is stripped. Only needed if you serve the app through a proxy or custom domain beyond the Railway URL.
   - `KIMI_API_KEY` — optional. Enables the live Moonshot AI Kimi analysis provider; without it, the app falls back to the deterministic fixture provider.
   - `RAILWAY_PUBLIC_DOMAIN` — provided by Railway automatically. The app adds it to the allowed Server Action origins on its own, so no manual origin configuration is needed for a standard Railway deployment.