---
name: smoke-eval
description: >-
  Run read-only conversation smoke tests against a LeadScope company's live
  configuration, instructions, and knowledge base using the real prompt and turn
  engine. Use to validate setup changes, compare Claude models (accuracy,
  latency, monthly cost), or author a regression suite for a new client.
---

# LeadScope Assistant Smoke Eval

Run repeatable, read-only conversation smoke tests for any LeadScope company against the exact production engine (`buildSystemPrompt`, `buildTurnContext`, `decideTurn`, `createAnthropicClient`, and `anthropicUsd`). Nothing is written to Postgres, WhatsApp, or HubSpot.

## When to use

- After editing a company's `Instrucciones`, `Configuración`, or `Conocimiento` files (for example uploading a new price list).
- Before switching a company's LLM model (for example comparing `claude-haiku-5-5` vs `claude-sonnet-5-5`).
- After changing platform engine code (`backend/src/engine/` or `backend/src/llm/`).
- When onboarding a new client and drafting its initial regression suite.

## Where files live

- Runner CLI: `backend/scripts/smoke-eval.ts` (`npm run eval:smoke` from `backend/`).
- Core library (assertions, platform auto-suite, HTML report): `backend/scripts/smoke-eval-lib.ts`.
- Company suites: `.agents/skills/smoke-eval/suites/<company-slug>.json` (no real customer PII, phone numbers, or secrets; use fictional lead names).

## Step-by-step workflow

### 1. Pick target company, models, and suite

1. Ask or infer the company slug (for example `altamira-uruguay`) and models to evaluate.
   - If the user does not specify `--models`, the runner defaults to the company's currently configured `config.llm.model`.
   - For model selection or onboarding, compare at least `claude-haiku-5-5,claude-sonnet-5-5`.
2. Check `.agents/skills/smoke-eval/suites/<slug>.json`.
   - If a suite exists, pass `--suite ../.agents/skills/smoke-eval/suites/<slug>.json`.
   - If no suite exists yet, either run the auto-generated platform suite alone (omit `--suite`) or read the company's live instructions and knowledge first and propose 8 to 12 business scenarios to save in `.agents/skills/smoke-eval/suites/<slug>.json`.

### 2. Load the company's live config and knowledge (read-only)

Choose whichever read-only source is available in the current environment:

- **Option A: Export a JSON snapshot via Supabase MCP (preferred when running against production without local `DATABASE_URL`).**
  Run three read-only SQL queries for the target company slug:
  1. `SELECT id, slug, name, instructions, config FROM "Company" WHERE slug = '<slug>';`
  2. `SELECT id, name, "parentId" FROM "KnowledgeFolder" WHERE "companyId" = '<id>' ORDER BY name;`
  3. `SELECT id, "folderId", name, format, visibility, "includeInPrompt", "storagePath", description, text, "updatedAt" FROM "KnowledgeFile" WHERE "companyId" = '<id>' ORDER BY name;`
  Write `{ "company": ..., "folders": [...], "files": [...] }` to a temporary/scratch JSON file (never commit live customer snapshots to the repo) and pass `--snapshot <snapshot.json>`.
- **Option B: Read directly from Postgres.**
  If `backend/.env` or `DATABASE_URL` points to the target database, pass `--company <slug>` instead of `--snapshot`.

Optional draft testing: pass `--instructions <draft.md>` to evaluate unsaved instruction edits without modifying the database.

### 3. Obtain `ANTHROPIC_API_KEY` safely

- If `ANTHROPIC_API_KEY` is already set in the shell environment, use it directly.
- Otherwise, request it from the user via `request_secret` (`delivery: "file"`, `label: "Anthropic API Key"`, `url: "https://console.anthropic.com/settings/keys"`).
- Pass it only inline to the command (`ANTHROPIC_API_KEY="$(cat <file>)"`). Never read, print, log, or save the key, and never extract keys from Render env vars or `Company.encryptedSecrets`.

### 4. Execute the smoke eval

From `backend/` (ensure dependencies are installed; in a fresh git worktree, run `npm ci` or follow the workspace setup):

```bash
npm run eval:smoke -- \
  --snapshot /tmp/leadscope-snapshot.json \
  --suite ../.agents/skills/smoke-eval/suites/<slug>.json \
  --models claude-sonnet-5-5,claude-haiku-5-5 \
  --out /tmp/smoke-eval-results.json \
  --html /tmp/smoke-eval-report.html \
  --no-fail-exit
```

Useful flags:
- `--only id1,id2`: run a subset of scenarios for fast iteration.
- `--no-platform`: skip the auto-generated platform scenarios (`callNow`, `not_interested`, `forbiddenTopics`, public files).
- `--instructions /path/to/draft.md`: override `Company.instructions` locally.
- `--no-fail-exit`: keep exit code `0` even when a scenario fails so you can still inspect the generated report.

### 5. Present the visual report and recommendations

1. If `html_render` is available (for example in T3 Code), display `/tmp/smoke-eval-report.html` inline so the user can inspect KPIs, cost/latency bars, the pass/fail matrix, and full turn-by-turn bubbles.
2. Summarize only what the report does not already show: root causes behind any failures (distinguishing prompt/config issues from platform engine issues or model capability gaps) and a concrete recommendation on which model or setting to use.

## Suite JSON format

```json
{
  "companySlug": "example-co",
  "description": "Short description of what this suite guards",
  "defaultExpect": {
    "noMarkdown": true,
    "noEmoji": true
  },
  "scenarios": [
    {
      "id": "01-example",
      "title": "Short label shown in the report",
      "rule": "Human-readable business expectation",
      "leadName": "Camila",
      "turns": [
        {
          "lead": "First message from the lead",
          "expect": {
            "stage": "qualifying",
            "collectedEmpty": ["budget"],
            "mustContain": ["USD"],
            "mustNotContain": ["presupuesto"]
          }
        },
        {
          "lead": "Follow-up message",
          "expect": {
            "stage": "disqualified",
            "intent": "disqualified",
            "forbiddenTopic": false
          }
        }
      ]
    }
  ]
}
```

Supported `expect` fields: `stage`, `stageNot`, `intent`, `callNow`, `needsHuman`, `forbiddenTopic` (`boolean | string`), `collectedPresent`, `collectedEmpty`, `sentFilesCount`, `sentFilesMin`, `sentFilesContain`, `mustContain` (case-insensitive regexes), `mustNotContain` (case-insensitive regexes), `noMarkdown`, `noEmoji`.

## Adding a new client suite

1. Fetch the company's live `Company`, `KnowledgeFolder`, and `KnowledgeFile` rows read-only.
2. Derive 8 to 12 realistic scenarios covering:
   - Core products/services and current price floors from knowledge files.
   - Unavailable items or out-of-scope requests (must disqualify cleanly without offering an advisor).
   - Ambiguous inputs requiring clarification before filling required `collect` fields (must stay in `qualifying`).
   - A clearly qualified lead providing all required items without a call time (must set `intent: "qualified"` and reach `to_contact`).
   - Public file delivery (when public files exist) without leaking internal filenames.
3. Save to `.agents/skills/smoke-eval/suites/<slug>.json` using fictional names only, then verify with `npm test` in `backend/`.
