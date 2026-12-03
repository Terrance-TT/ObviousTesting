# OD-8 — Probe-judgment evaluation

A labeled evaluation of the adapter's `judgeProbeSupport` accuracy: 22 synthetic
cases with known ground truth, run through the live Kimi adapter (or the
deterministic fixture as a control), producing per-case rows and summary metrics.

- **Offline only.** The script imports no DB module and writes no rows anywhere;
  the only file it writes is the `--out` results file. The deletion/redaction
  surface (`probe_turns_no_update`, account deletion) is never in play.
- **App unchanged.** Everything here is additive: cases, the script, its tests,
  and the npm script.
- **Reject-never-repair applies to the eval's own data.** Every case id is
  validated against the release ontology before any adapter call; a mismatch
  refuses the run.

## Usage

```
npm run eval:probe-judgment                       # live Kimi (requires KIMI_API_KEY or SECRET_KIMI_API_KEY)
npm run eval:probe-judgment -- --adapter=kimi     # same, explicit
npm run eval:probe-judgment -- --adapter=fixture  # deterministic control, no key needed
```

Flags: `--cases=<path>` (default `scripts/eval-probe-judgment/cases.json`),
`--adapter=kimi|fixture` (default resolved from the key env; with no key and no
flag the script refuses rather than silently substituting the fixture),
`--out=<path>` (default `scripts/eval-probe-judgment/results-kimi.json`).

Set `KIMI_API_KEY` (or `SECRET_KIMI_API_KEY`) before a live run. Every results
row records the prompt version (`kimi-probe-judgment-1.0.0` or
`fixture-probe-1.0.0`) — the `ProbeJudgmentResult` type carries no version
itself, so the script stamps it.

## Files

- `cases.json` — the labeled set. Source material: the workbook's synthetic
  PROBE_Benchmark sheet (mapped where its cases fit the release's six CAUSE ids)
  plus cases authored for OD-8 from the CAUSE_Codebook's inclusion/exclusion
  criteria and near-miss counterexamples. All synthetic; no real student text;
  no College Board content; handoff-derived sheets excluded.
- `eval.ts` — the pure core: validation, input construction, outcome
  classification, row building, metrics. Unit-driven by `tests/evalRun.test.ts`.
- `main.ts` — the thin I/O shell: flags, release read, adapter construction
  (with a capture wrapper over the Kimi fetch seam), result write.
- `results-fixture.json` — the committed fixture-control run (the live Kimi run
  is executed on demand with the project key and is not committed by default).
- `tests/evalCases.test.ts` — executable documentation of the committed set:
  schema, release-id validation, coverage matrix.

## Coverage (enforced by tests)

- Each of the release's six CAUSE ids is targeted by at least one
  supported-expectation case and appears as the quoted non-target of at least
  one adversarial out-of-set case (a response that describes it while it is
  deliberately not targeted — the correct judgment is null).
- At least four unresolved-expectation cases: empty response, explicit
  non-recall, hedged post-feedback uncertainty, repeated non-answers.

## Reading the results

The summary prints: accuracy on supported-expectation cases, the unresolved
split (false-unresolved vs resolved-as-expected), the false-support rate,
out-of-set attempt counts, and a per-cause table with n. The sample-size caveat
is printed with every summary: 22 cases bound the confidence of every percentage;
per-cause cells may hold a single case. Fixture-control misses are either label
artifacts or keyword-rule gaps — `results-fixture.json`'s `failureReason` and
`rawSupport` fields distinguish them.
