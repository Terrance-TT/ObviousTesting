# ObviousTesting

## Deploying to Railway

1. **Create the project.** In Railway, create a new project from this GitHub repo. `railway.json` in the repo root selects the NIXPACKS builder and starts the app with `npm run start`; the healthcheck lives at `/`.
2. **Attach a persistent volume.** SQLite is the datastore, so its file must survive deploys. Attach a Railway volume and mount it at `/data`, then set the environment variable below so the store lands on it:
   - `ORBIT_DB_PATH=/data/orbit.db` — path to the SQLite file. If unset, the app defaults to `data/orbit.db` (relative to the working directory). After the first deploy, seed the store once via `npm run seed:db` (e.g. from a Railway one-off command or locally against the mounted volume). On boot the app also upgrades an older store in place (adds missing columns, e.g. `analysis_runs.observed_err`), so an existing volume needs no manual migration.
3. **Set the remaining environment variables:**
   - `ORBIT_ALLOWED_ORIGINS` — optional. Comma-separated hostnames that Server Actions may be invoked from; entries may include a scheme, which is stripped. Only needed if you serve the app through a proxy or custom domain beyond the Railway URL.
   - `KIMI_API_KEY` — optional. Enables the live Moonshot AI Kimi analysis provider; without it, the app falls back to the deterministic fixture provider.
   - `ORBIT_PATTERN_THRESHOLD` — optional, default `2`. Recurrence count per layer (observed ERR types; live CAUSE hypotheses) at which a candidate pattern appears in the researcher's pattern view (`/inspector/patterns`). Lower to `1` to make every live CAUSE and every observed ERR type a candidate; values below 1 are floored at 1, unparsable values fall back to the default.
   - `RAILWAY_PUBLIC_DOMAIN` — provided by Railway automatically. The app adds it to the allowed Server Action origins on its own, so no manual origin configuration is needed for a standard Railway deployment.

## Pattern layer (researcher view)

`/inspector/patterns` aggregates one student's runs on read — no pattern state is ever stored. Two separate layers: **observed ERR types** (what the adapter classified in the chosen-vs-key comparison) and **live CAUSE hypotheses** (counted across all analyzed questions regardless of answer correctness; eliminated hypotheses never count). An ERR type whose recurrence crosses the threshold elevates the CAUSEs hypothesized live in the same runs, labeled *observed co-occurrence* with the release version — never a taxonomy edge: release 1.1.0 forbids ERR→CAUSE edges, and answers alone cannot establish causes.

**Observed-ERR adapter contract (D1):** every analysis adapter additionally emits `observedErr: { errId, evidenceSpanIds? } | null` per run — the mismatch TYPE of the option the student selected against the correct key, classified against `release.ontology.errs`. The fixture adapter maps each wrong pick deterministically; the Kimi adapter is prompted with the ERR codebook (prompt version `kimi-analysis-1.1.0`) and its classification is validated like `causeId`s — an invented id fails the run, and a correct or unclassifiable answer stores null.

**Demo data:** `npm run demo:student` (with `ORBIT_DB_PATH` set) drives the real loop — consent → attempt → reflection → analysis → probe turn → fresh attempt → outcome — for one three-question demo student whose runs cross the default threshold. It is idempotent: a re-run writes nothing. The pattern-view E2E consumes it.

### Deferred taxonomy decision (for Adam)

Whether a future taxonomy release adds **ERR↔CAUSE association edges** and **CAUSE→pair links** — which would upgrade the pattern view's co-occurrence heuristics and pair-drawing heuristic to release-backed links — is a research decision, deliberately not made here. The workbook and export pipeline are untouched by the pattern layer (the workbook-isolation guard enforces this in CI).