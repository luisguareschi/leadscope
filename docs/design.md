# Design of the WhatsApp lead assistant (v1, first client Altamira Uruguay)

Internal design for Luis. The commercial contract with Altamira is the HTML proposal. This file is how we build it.

**Status (Nov 2026).** Altamira is launching to production in late November or early December 2026. Software ownership is settled. Luis owns LeadScope and Altamira is a licensed client. A second client, Paso Real Logistics, is starting onboarding. The build exists (backend, backoffice, tests, Docker image, CI). A company with no key for an integration runs on an in-process fake in development only. v1 knowledge is files operators upload in the backoffice. Google Drive / Sheets sync is later.

## Goal

Qualify WhatsApp leads, answer the questions that repeat, and hand a clean summary to a human advisor in the CRM. The assistant does not book visits, does not quote future rental yields, and does not replace the sales team.

Altamira Uruguay is the first client. Volume they reported: about 15 to 20 leads a day and about 60 conversations a day. About 70% write outside office hours.

**Product goal.** Luis owns LeadScope and licenses it across industries as a multi-company product (Altamira Uruguay first, Paso Real Logistics second). One shared deployment serves all companies, with every row scoped by company and behavior driven by company config and instructions. See [Multi-company](#multi-company).

## Repo layout

One repo, two apps. No Turborepo.

```
backend/      TypeScript HTTP service (Express). Kapso WhatsApp webhook, conversation engine, CRM, knowledge uploads.
backoffice/   Next.js (client-side), shadcn, Tailwind, React Query (Revolut Business look, light and dark). Threads, pause, writing to a lead, knowledge files, company secrets.
docs/         Proposal, meeting notes, this design.
docker-compose.yml   Local Postgres (plus a test database).
```

The backoffice calls the backend over HTTP. It does not talk to Postgres. Shared types can live in a small `shared/` folder later if duplication becomes painful. Do not add that on day one.

Backend source layout:

```
backend/src/
  features/<resource>/        one controller + one service per endpoint, plus a routes file per resource
                              (threads, knowledge, secrets, settings, integrations, companies, me, kapso-webhook, whatsapp-connection, form-leads). Services call Prisma directly.
  engine/                     pure: turn decisions (states, qualify gate), prompt building (platform rules + company instructions + knowledge), history, guardrails
  conversation/               the pipeline: record inbound, reply scheduler, one bot turn, CRM sync, sweeper, lease
  integrations/
    whatsapp/                 Channel interface, fake channel, template parsing; kapso/: webhook parsing, signature, send text/template, connection check, template lookup and listing
    crm/                      Crm interface, HubSpot adapter, fake CRM, HubSpot check and record link
    knowledge/                text extraction from uploaded files
    registry.ts               picks the real adapter or the fake per company
  llm/                        complete() around Anthropic (tool use), and the local fake
  companies/                  company config schema (and the stricter one for saving), starter config and instructions, encrypted secrets, loading a company
  http/                       session auth, platform-admin allowlist, company access (support access + audit), input validation, error handler
  lib/                        env-free helpers: Prisma client, logger, crypto, phone numbers
backend/prisma/               schema, migrations, development seed (Altamira's config lives in seed-data/)
backend/scripts/              terminal chat, signed test webhook, debug company secret, add an operator
```

The engine never imports HubSpot, Google, Kapso, or Meta directly. It talks to small interfaces (`Crm`, `Channel`, `LlmClient`). Adding a second CRM means a new adapter folder, not a rewrite.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript | Same language in both apps. |
| Backend | Express 5 on Node 22, deployed as a Docker image | Familiar HTTP server. A small always-on container, so the webhook and the LLM call are not cut off. The container applies migrations on start. |
| Backoffice | Next.js 16 + shadcn (base-vega style on Base UI, restyled after Revolut Business) + Tailwind 4 + React Query, client-first | UI and routing only. Pages are client components, with data from React Query against the backend. Cache Components are off. The layout comes from the shadcn `dashboard-01` block. Light and dark themes come from CSS variables (see [Visual style](#visual-style)). |
| Database | Supabase Postgres | Managed Postgres. |
| ORM | Prisma 7 with the `pg` driver adapter | Schema and all queries from the backend. The runtime uses the Supabase pooled connection, and migrations use the direct connection (`prisma.config.ts`). |
| Auth | Supabase Auth (browser client in the backoffice) | Email login. Public signup off. The backoffice sends the Supabase JWT to the backend. An operator row maps the login to a company; one login can have a row in several companies. A signed-in email on `PLATFORM_ADMIN_EMAILS` can open Empresas with no operator row and no companies. |
| LLM | Anthropic (`claude-haiku-4-5` to start) | Already agreed with Altamira. Each company uses its own API key. One `complete()` wrapper, so a later provider swap is one file. No fine-tune. No multi-provider framework. |
| WhatsApp | Official WhatsApp Cloud API through Kapso (a Business Solution Provider) | The company's own number in its own Kapso project and its own Meta Business portfolio. Meta Cloud API direct was dropped in Oct 2026 because the client did not want to set up and maintain a Meta app. See [WhatsApp through Kapso](#whatsapp-through-kapso). |
| CRM | HubSpot API (first adapter) | Direct API. No Zapier / Make / n8n. No HubSpot native AI. |
| Knowledge | Files operators upload in the backoffice + Supabase Storage | PDF, Word (DOCX, DOC), Excel (XLSX, XLS), OpenDocument (ODT, ODS), PowerPoint (PPTX), CSV/TSV, plain text, Markdown, HTML, JSON, plus images (JPG, PNG, WebP). Extracted text is stored in Postgres for the prompt; original binaries are stored in Supabase Storage (`SUPABASE_STORAGE_BUCKET`, in-memory fake in dev/test). Files are strictly marked `internal` (knowledge-only) or `public` (sendable to leads). No RAG. Google Drive / Sheets is later. |

## Architecture

```mermaid
flowchart LR
  wa[WhatsApp] --> kapso[Kapso] --> api[backend]
  hsForm[HubSpot form workflow] --> api
  site[Public pages, optional] --> api
  api --> db[(Supabase Postgres)]
  api --> hs[HubSpot]
  api --> llm[Anthropic]
  office[backoffice] --> api
  office --> auth[Supabase Auth]
```

1. Kapso posts an inbound message to the company's webhook (`/webhooks/kapso/<slug>`). The backend verifies it with that company's webhook secret, checks that the `phone_number_id` is the company's number, stores the message, and returns 200 right away.
2. Processing happens after the response. Messages for one thread are handled one at a time. A short wait (a few seconds) groups messages a lead sends in a row into one reply.
3. When a reply is needed, the engine loads the company config and the extracted text of that company's uploaded files. It builds the system prompt, the knowledge block, and the recent messages, and calls Anthropic.
4. The model returns structured output: the reply text plus any extracted fields (see [Conversation](#conversation)). The engine updates the thread state from those fields, runs the guardrails, then sends the reply.
5. When the company has HubSpot on, the CRM contact is created from the lead's first message (or form) and updated after each turn that changes what it shows. This runs in the background, so no reply waits for it. See [CRM](#crm-hubspot-first).
6. Operators open the backoffice, sign in with Supabase Auth, and call the backend with the JWT. From there they list their company's threads, pause one, and write to a lead through the company's number. They upload, replace, rename, move, and delete knowledge files and organize them in folders. They set and clear that company's integration secrets, and edit its settings and instructions.

### WhatsApp through Kapso

Kapso is a Business Solution Provider for the official WhatsApp Cloud API (docs: https://docs.kapso.ai). The client did not want to set up and maintain a Meta developer app, so v1 uses Kapso instead of Meta Cloud API direct. The channel stays behind `Channel` (`integrations/whatsapp/channel.ts`). Another provider would be a new adapter folder next to `kapso/` with its own webhook route.

- **Per company.** Each company has one Kapso project and its own number, connected through Meta's embedded signup (Coexistence with the WhatsApp Business app, or a dedicated number). The WABA is in the company's own Meta Business portfolio. Meta is paid by card in the company's own WhatsApp account, not with Kapso credits. A WABA on Kapso's credit line cannot switch to a card later, and it blocks a move to another provider until Kapso revokes it. Message retention is 30 days on a paid Kapso plan. Never use a Kapso-provided number, since those are licensed and can be reclaimed.
- **Values in LeadScope.** The phone number id (Meta's id, which Kapso shows; a unique column on the company), `kapsoApiKey` (the project API key), and `kapsoWebhookSecret` (the webhook's `secret_key`). The panel shows the webhook URL for the company and runs a connection check.
- **Inbound.** A Kapso webhook of kind `kapso`, payload v2, at `/webhooks/kapso/<slug>`, with the events `whatsapp.message.received` plus the four status events. Batched (buffered) deliveries are read too. History-sync backfills and messages another app handles are not stored. A message with neither a phone number nor a business-scoped user id is logged and skipped. On a Coexistence number, what the team writes in the WhatsApp Business App arrives as `whatsapp.message.sent` (origin `business_app`), sometimes also as an outbound `whatsapp.message.received`. It is stored once (by WhatsApp message id) on the lead's thread, found from the recipient, and pauses the bot there (see "Writing from the panel"). Every other `sent` is a receipt.
- **History sync.** Configuración → Integraciones → WhatsApp (Kapso) → Sincronizar historial imports the number's past conversations on demand, read-only on Kapso's side: List messages (`GET /platform/v1/whatsapp/messages?phone_number_id=&limit=100`, newest first, `after=<paging.next>`), only the last 14 days (`HISTORY_DAYS`; the API has no date filter, so older messages are left out and paging stops after a page where every dated message is older: one old message is not enough, because chats Kapso copied in when the number was connected keep their original times and are not strictly in order), at most 200 pages per run (`truncated` when it stops with more left), no media downloaded. Pages are 500 ms apart. A 429 is waited out (Kapso's `Retry-After`, capped at 60 s, else 5, 10, 20, then 30 s; at most 2 minutes of waiting per run) and the same page asked for again; if Kapso still refuses or that budget runs out, the pages already read are imported and the result says `rateLimited` (a 429 on the first page still answers 429). Messages from the last 10 minutes are left to the live webhook: imported first, an inbound one would be stored as handled and the webhook would drop it as a duplicate, so the lead would get no reply (the next run picks them up if the webhook never did). The webhook and history share one parser (`kapso-message.ts`), and the webhook still ignores `history_sync` backfills. Messages are grouped by person (a message with both a BSUID and a phone links them, so one lead is one thread), matched to threads by BSUID then phone, and stored with `imported: true`. Outbound ones with origin `business_app` also get `sentFromWhatsappApp`, so they read as WhatsApp Business messages; other imported outbound ones show as "Enviado fuera del panel" (HubSpot: `Empresa (historial)`). A new thread starts paused (`pausedAt` now), with `createdAt` at its first message, `contacted` / `answer` and `contactedAt` at the last outbound if anyone answered, else `qualifying` / `greeting`. Imported inbound messages are `handledAt` their own time, so the engine, follow-ups, and `no_response` never pick them up, and nothing is queued for HubSpot (a lead's next live message syncs it as usual). An existing thread only gains the missing messages, empty identifiers, and later `lastInboundAt` / `lastMessageAt`; its stage, pause, assignee, CRM state, and `createdAt` are never touched. Re-running imports nothing twice (`waMessageId` is unique).
- **Outbound.** `POST https://api.kapso.ai/meta/whatsapp/v24.0/{phone_number_id}/messages` with `X-API-Key`, and Meta's body for text, the welcome template, and mark-as-read with the typing indicator. Kapso's own refusals (`insufficient_credits`, `thread_not_owner`, the 24-hour window) come back as channel errors, as Meta's did.
- **Cost.** Kapso Free (2,000 messages/month, 1 number) for testing, and Pro (USD 25/month, 100,000 messages, 3 numbers) for production. Meta's fees are separate. The client pays both Kapso and Meta.

## Multi-company

### Deployment model

One shared deployment for all companies. Every company-owned row has a `companyId`. Every query filters by it.

- With only Altamira, this behaves like a single-client build.
- A new client is a new `Company` row, its config, its secrets, and its WhatsApp number in its own Kapso project, with a Kapso webhook pointed at its own URL on the same backend. No new server or database.
- If a client ever requires its own isolated database, deploy the same Docker image a second time with its own environment. Same code, no fork.

### What lives in company config (not in code)

Operators edit all of this in Configuración (see [Company settings](#company-settings)).

- The assistant's own name (`assistantName`, for Altamira "Almira"). It may be empty, and then the assistant introduces itself only as the company's virtual assistant. The company's name is not config. It is `Company.name`, edited in the same General section and versioned on its own (see [Company settings](#company-settings)).
- Language and tone (for Altamira, Uruguayan Spanish with "vos").
- The information to collect (`collect`), up to 10 items. Each item has a key (how it is stored on the thread), a name (for the panel and HubSpot), a short description of what to find out (for the prompt, not a question to read out), and required or optional (the panel's switch says "Necesario para Por contactar" or "Opcional"). Altamira's, the seed's, and the starter config's are interest, budget, and whether they know the projects, all required.
- Forbidden topics in plain language (for Altamira, future rental yield and guaranteed returns). No regex patterns.
- Knowledge limits (`knowledge.*`): 60,000 characters of extracted text per file, 150,000 per company (about 40k tokens of prompt), and 15 MB per original upload. Brochure PDFs are large because of their images, so the upload cap is generous and the text caps do the real work.
- CRM adapter type and property names.
- WhatsApp template names. The phone number id is a unique column on the company, not config, because the webhook finds the company by it. Configuración edits it in Integraciones, next to the Kapso keys. It is saved on its own, and the stored config goes along unchanged, so no config version is written. Each change is kept as a version with who and when.
- Business hours, used when offering a call time.
- The fixed lines the engine sends (`messages.*`), the reply cap, and the model settings.

The company's own instructions (Markdown, stored as the raw string on `Company.instructions`) sit next to the config. Altamira's "about" line moved there from the config.

### Company settings

Configuración is one page for any operator of the company. There are no admin or member roles in the MVP. A platform admin uses it through support access, and those writes are audited like any other.

- **Asistente** (General, Conversación, Temas prohibidos, Mensajes fijos, Respuestas y límites) edits the config, with one draft across those sections and one save bar that appears while there are unsaved changes. The draft also covers the three config fields that live under Integraciones (the welcome template in Formularios, the HubSpot property in HubSpot, the model in Anthropic), and the same save bar shows there. They are still config fields, so Historial versions and restores them like the rest. Bienvenida y CRM was removed in Nov 2026, and Modelo y límites became Respuestas y límites (temperature, history, wait, and the knowledge limits).
  - General also edits the company's name (`Company.name`). It is the one source of truth, read by the prompt, Empresas, the sidebar, and the support bar. It is sent in the same request as the config and kept as its own version kind (`companyName`), next to the assistant's name (`config.assistantName`). The prompt never uses one for the other, for example "Almira, the virtual assistant of Altamira", "Instructions from Altamira", "an advisor from Altamira".
  - Before saving, the API checks the config with a stricter schema than the one that loads it: required texts and lengths, a timezone and language the runtime knows, a country libphonenumber supports, one to 10 collect items with unique keys (letters, digits, and underscores, starting with a letter), a Meta template name and language code, a HubSpot internal property name, a `claude-…` model id, bounded numbers, and knowledge limits that still fit the files already uploaded. Unknown keys are rejected. Errors come back per field, in Spanish (a collect item's as `collect.<index>.<field>`, the cap as `collect`).
  - Configs saved before the collect list existed (three `questions`, `forbiddenTopics.patterns`) are upgraded on read and on restore. The questions become the three required items under the same keys, with their wording as the description, and the patterns are dropped. The migration rewrote the stored rows and versions the same way.
  - Configs saved before the names were split had one `displayName`. It was labeled "Nombre del asistente" but the prompt used it as the company's name. It became `assistantName`, or an empty one when it only repeated `Company.name`. The migration `20261022090000_assistant_and_company_names` rewrote rows and versions the same way and gave every company a first `companyName` version.
- **Instrucciones** edits the company instructions as Markdown (up to 20,000 characters). Editar shows the raw text with a toolbar for bold, italic, a heading, and lists; Vista previa renders the unsaved draft. The last mode is remembered in the browser. The saved value is still the raw string. **Reglas y prompt** shows the platform rules read-only. A side panel shows the full prompt the model would receive on the next turn: the cached block (platform rules, instructions, knowledge), the knowledge files in the order the block lists them with their folder paths (Conocimiento tab), the per-turn context for a first-time lead, and the `submit_turn` tool. The preview and the engine build the cached block with the same function.
- **Integraciones** has one section per provider (see [Integrations](#integrations)): WhatsApp (Kapso), Formularios, HubSpot, Anthropic. Secrets and the HubSpot switch save on their own, right away.
- **Historial** lists every save of the config, the instructions, the company's name, or the WhatsApp phone number id, newest first, with who saved it, when, and whether it came through support access. Restoring a version re-checks it against today's rules and saves it again as a new version. The one in use stays in the history. Saving or restoring what is already there writes nothing.

Every company has a first version of each. The migrations write one for existing companies, and Empresas writes one when it creates a company.

### Secrets per company

The Anthropic API key (`anthropicApiKey`), Kapso API key (`kapsoApiKey`), Kapso webhook secret (`kapsoWebhookSecret`), HubSpot access token (`hubspotAccessToken`), and form-lead secret (`formLeadSecret`) are per company. A payload saved before Kapso may still hold `metaAccessToken`. Decrypting ignores it, the next save drops it, and `npm run secrets:prune -- --apply` removes it everywhere. The secrets are encrypted together on the Company row with AES-256-GCM. The encryption key (`SECRETS_ENCRYPTION_KEY`) lives only in the server environment and is never entered in the panel.

An operator sets these for their own company from Configuración → Integraciones in the backoffice. The API is write-only. It reports whether each secret is set and, when the value is longer than 4 characters, the last 4. It never returns the full secret. Saving a value replaces that one secret. An empty value is rejected, so it cannot wipe a secret, and Quitar clears one on purpose. The company id comes from the operator's session, so one company cannot read or write another's keys. The only exception is a platform admin in [support access](#support-access), whose writes are recorded.

`npm run company:secret` still writes the same fields from a checkout, for debugging. It is not how a company sets them.

Platform secrets (database URLs, encryption key, Supabase URL and keys) stay in environment variables. WhatsApp has no platform-wide secret. There is no Meta app, so there is no app secret or verify token. No Vault in v1. Google access is not a v1 secret. Drive / Sheets sync and a Connect Google OAuth flow are later. MCP is not the plan.

### Creating a company

A fresh database has no companies and no operators. `db:seed` and `operator:add` are local fixtures only (demo threads, a sample file). A production setup does not run them. The container applies migrations and starts. It does not seed.

A signed-in Supabase user whose email is on `PLATFORM_ADMIN_EMAILS` can open Empresas and call `GET /internal/me`, `GET /internal/companies`, and `POST /internal/companies` with no operator row. The check is the session email (the JWT, or the dev token). It is not hardcoded. Company routes (threads, knowledge, secrets) need a company, which comes from the login's operator row or from support access below. With neither, the panel sends the admin to Empresas and hides the company pages.

Creating a company writes the company row (with the typed name, which operators can change later in General), the slug, a starter config (no assistant name, the three starter items to collect, default knowledge limits, no welcome template), and the first operator. That operator gets the Supabase invitation described below. That is how the first company, including Altamira, is created. It does not collect API keys and does not set a WhatsApp phone number id. The company sets that in Configuración → Integraciones. The same page lists existing companies (name, slug, operator emails), each with Entrar. The operator created there sets a password from the invitation and only sees their own companies. They set secrets in Configuración → Integraciones. An operator whose email is not on the list gets no nav item and 403 on the company routes.

### Archiving and deleting a company

From Empresas a platform admin can archive, restore, or delete a company. Archived companies are hidden from the default list. Mostrar archivadas shows them with Restaurar.

- **Archive** (`Company.archivedAt`) is reversible and deletes nothing. While a company is archived:
  - its operators get 403 `company_archived` on every panel route, and the panel shows that reason;
  - support access into it is refused;
  - the WhatsApp webhook ignores its number, so messages are not stored and get no reply, like a number with no company;
  - a turn already queued for one of its threads is dropped;
  - its form-lead hook answers 404.

  Restoring undoes all of it. Messages sent while it was archived are not recovered.
- **Delete** is permanent and asks for the company's slug typed back (`DELETE /internal/companies/:id` with `{ confirmSlug }`; anything else is a 400 `slug_mismatch`). It removes the company and, by cascade, its operators, threads, messages, knowledge files, usage, and settings versions. Each operator's Supabase user is then removed under the same rule as deleting one operator.

### Operators

A platform admin manages a company's operators from Empresas (Operadores in the row's menu) or inside the company through support access (Configuración → Operadores, shown only then). Company operators do not see or call this.

- **Add** saves the operator row. It then calls Supabase's admin API with the service role key (`SUPABASE_SERVICE_ROLE_KEY`, server only) to create the Supabase user and email the invitation. The invitation link lands on `/auth/set-password` of the panel that sent the request (its `Origin`, when it matches `BACKOFFICE_ORIGIN`; otherwise the first exact entry there). `BACKOFFICE_ORIGIN` is a comma-separated list where one `*` may stand for part of the first host label (Render PR previews). CORS uses the same list. The row is linked to that user right away. If a Supabase user with that email already exists with a password, it is linked and no email is sent. If Supabase refuses (no service role key, rate limit, bad key, network), the row stays with the reason in Spanish (`inviteError`), the panel shows it, and Reenviar invitación tries again. An email that is already an operator of that company is a 409 `email_taken`. An operator of another company is added like anyone else and linked to the login they already have (with a password, no email is sent). Creating a company works the same way for its first operator.
- **Resend** sends the invitation again. For an account that already has a password, Supabase does not re-invite, so it sends the password-reset email to the same page.
- **Archive** (`Operator.archivedAt`) blocks that login in that company with 403 `operator_archived` on every panel route until it is restored. Its other companies stay open. It also takes the operator out of the assignee picker. Threads they already had keep them, shown as archived. The Supabase user is not banned. The API is what refuses it. A platform admin whose own operator row (or company) is archived still gets Empresas.
- **Delete** removes the operator row. Files they uploaded keep the text, with no uploader. Threads they had become unassigned. A thread they marked contacted keeps their email. Their Supabase user is deleted too, unless that login is still an operator of another company or is on `PLATFORM_ADMIN_EMAILS`.
- With `AUTH_MODE=dev` an in-memory stand-in replaces Supabase, so local runs never send email.

Every write from Empresas to an existing company (archive, restore, delete, and each operator change) is recorded in `AdminAuditEntry` like a support-access write. An audit entry keeps the company's slug and survives the company's deletion (its company id becomes null).

### Support access

Entrar on Empresas lets a platform admin work inside one company's panel, for setup and support, without an operator row there.

- The panel keeps the entered company per browser tab and sends `X-Company-Id: <company id>` on every API request. Entering and leaving reload the page, so no cached data from one company shows under another.
- The same header carries an operator's pick in the company switcher (see [Several companies per login](#several-companies-per-login)). When the login has an active operator row in that company, the request runs as that operator, even for a platform admin, and is not support access. Otherwise only a signed-in email on `PLATFORM_ADMIN_EMAILS` gets in, as support access. A header naming a company that does not exist is then a 404. Anyone else gets 403 `company_not_accessible`, and the API never falls back to another company. An admin whose own row in that company is archived enters through support access.
- `GET /internal/me` then returns that company and `supportAccess: true`. The panel shows a bar at the top, "Viendo como administrador: <empresa>", with Volver a Empresas. The sidebar shows the company pages and hides Empresas while inside.
- Every write (POST, PUT, PATCH, DELETE) on a company route made this way is recorded in `AdminAuditEntry` before it runs, with the admin email, company, method and path, and time, and then the response status. Reads are not recorded. Request bodies are never stored, since they can hold secrets. There is no screen to browse the table yet.
- Uploads made through support access have no operator (`uploadedById` is null). The audit entry says who made them.

### Several companies per login

One login (one email, one Supabase user) can be an operator of several companies, with one `Operator` row per company. Email and Supabase user are unique per company, not globally (`20261126120000_multi_company_operators`, indexes only). On a Supabase login, rows created by email in other companies get the Supabase user, except in a company where it is already linked to a row.

- `GET /internal/me` lists the login's active companies (`companies`: id, name, slug, `assistantPaused`, by name). Without `X-Company-Id` the API uses the oldest active membership.
- With more than one, the panel shows a company switcher: the company row under the logo in the sidebar, and a tappable subtitle under the page title below `md` that opens a bottom sheet. It is hidden inside support access, where the support bar stays.
- The pick is kept per tab (sessionStorage) and as the login's last pick (localStorage), so a new tab opens in it. A tab keeps the company it rendered, so a switch in another tab does not move it. Switching reloads the page on the same company page (Conversaciones for a thread or anything else), so no cached data from one company shows under another.
- An archived row, or an archived company, blocks only that company. If the tab's company is no longer open, the panel forgets it and reloads in the next one; with none left, it shows the reason.
- Signing out forgets the pick.

`prisma/seed-data/altamira.ts` is the local fixture's copy. Production does not apply it.

### Not in v1

Self-signup, billing, a customer admin for their own company, and onboarding wizards. Configuración → Integraciones is not the company-creation screen. An operator only writes secrets for the company they already belong to. Operators cannot add or remove other operators.

## Knowledge

No RAG. No embeddings. No live website browsing during a chat. The v1 source is files operators upload in the backoffice, per company. Text is extracted on upload, stored in Postgres, and pasted into the LLM prompt when the bot answers.

Supported formats: PDF, Word (DOCX, DOC), Excel (XLSX, XLSM, XLS), OpenDocument (ODT, ODS), PowerPoint (PPTX), CSV/TSV, plain text, Markdown, HTML, and JSON. Spreadsheets become one CSV block per sheet. Plain-text files saved as Windows-1252 or UTF-16 (common from Excel and Notepad) are decoded correctly.

Extracted text is capped so it fits the prompt. The defaults live on the company config: 60,000 characters per file (`knowledge.maxCharsPerFile`), 150,000 per company (`knowledge.maxCharsTotal`), and 15 MB per upload (`knowledge.maxFileBytes`). An upload over a cap is rejected with a message that says by how much. It is never silently truncated, because a cut could drop a price.

Uploads are checked before parsing. The extension must be supported, and the first bytes must match it. A PDF with no text layer (a scan) is rejected, and the operator is told to upload a version with text. Only the extracted text and metadata are stored, not the original file. Uploading a file with the same name (any case) to the same folder replaces it. The same name in another folder is another file. "Reemplazar" on a row swaps a file for one with another name, in the same folder. Operators can preview the extracted text, so a badly exported file is caught before the bot quotes from it.

### Folders

Operators organize files in folders (`KnowledgeFolder`), nested to any depth, for example one per project: Proyectos / Tres Cruces. Files and folders with no folder are at the root. Files from before folders existed were migrated there (`20261102120000_knowledge_folders`). Folders have no descriptions. Any file may carry an optional operator description (up to 300 characters), rendered as a `description` attribute on its `<document>` tag; the path and that note are the context. When documents disagree, specific price, inventory, or availability lists override general brochures or overviews regardless of upload date; between documents of the same kind, the most recently updated wins.

- **Names.** A folder name is unique (any case) among the folders of its parent, and a file name among the files of its folder. Names are trimmed, up to 100 characters for a folder and 200 for a file. They may not contain `/` or `\`, which the prompt uses between folders. Renaming a file keeps its extension ("Precios 2027" for `precios.xlsx` becomes `Precios 2027.xlsx`). A rename or move onto a name that is already there is a 409 `name_taken` that says where.
- **Moving.** A file or folder moves into any folder of the company or back to the root, by drag and drop or with Mover a…. A folder moves with everything inside it and never into itself or a folder inside it (400 `folder_cycle`). Renaming or moving a file keeps its date, which the prompt shows as `updated` (the date of its content).
- **Deleting** a folder deletes its subfolders and files by cascade. The panel asks first when it has anything inside, with the number of files. The API answers with how many folders and files went.
- **Consistency.** Structural writes (create, rename, move, delete, upload, replace) run in a transaction that takes a per-company advisory lock (`pg_advisory_xact_lock`). Two moves at once cannot build a cycle, and a name or size check sees the same tree as the write after it. Uniqueness is also in the database: `(parentId, nameKey)` / `(folderId, nameKey)`, plus partial unique indexes on `(companyId, nameKey)` for the root (Prisma's `partialIndexes` preview feature).
- Every folder and file is company-scoped. Another company's folder is a 404 as a parent, a destination, or an upload target. Writes through support access are audited like any other.

Allowlisted public pages (`siteNotes`) are not built in the MVP, because uploads cover the same facts. They stay optional for later.

### How facts reach the chatbot

```mermaid
flowchart TD
  upload[Operator upload in the backoffice] --> extract[Extract text on upload]
  extract --> files[(Uploaded file text in Postgres)]
  web[Allowlisted public pages, optional] --> notes[siteNotes]
  promptBase[Platform rules in code] --> build[Build messages for Anthropic]
  companyConfig[Company config] --> promptBase
  instructions[Company instructions] --> build
  files --> build
  notes --> build
  thread[Thread state + recent messages] --> build
  build --> llm[Anthropic]
```

Five pieces, kept separate on purpose:

1. **Platform rules (in code).** These are the behavior shared by every company and anything the engine depends on. The model answers only from the knowledge block. It finds out the configured items naturally (any order, one question at a time, never re-asking what the lead said). It fills the `submit_turn` fields the engine parses. The lead goes to an advisor only after every required item, or right away on `callNow` (an advisor will contact them as soon as possible; a number to call now only if the company instructions give one). `needsHuman` and `forbiddenTopic` mean the fixed line goes out and the bot waits. Messages marked as an advisor's are the company's word, never contradicted or re-asked. Replies go out only inside WhatsApp's 24-hour window, with no follow-ups. Luis edits these rules. Configuración shows them read-only.
2. **Company config.** The company-specific parts filled into those rules: the assistant's name (and the company's, from `Company.name`), language, tone, the items to collect, forbidden topics, and the fixed lines.
3. **Company instructions.** Markdown the company writes in its own words, stored and sent as that raw string, placed right after the platform rules. The prompt says the platform rules win if the two disagree, and the engine enforces the parts that matter in code anyway (state, guardrails, window).
4. **Uploaded files.** The commercial source, in the operators' folders. Price-from, typology, delivery, and orientation come from the extracted text. The folder path says which project a file is about. Re-uploading a file (same name, same folder) replaces its previous version. If the operator does not re-upload, prices go stale. Full inventory and unit-level availability stay with the advisor and are not dumped in chat.
5. **Allowlisted public pages, stored as `siteNotes`.** Optional and secondary. Stable facts only (address, amenities, neighborhood). A scheduled fetch can strip the HTML to plain text. Skip it when no allowlist is set. The bot does not open URLs while chatting.

At reply time the backend:

1. Loads the extracted text of that company's uploaded files and its folders, plus site notes when they exist.
2. Formats them into a short knowledge block (structured text, not a vector search). Files are grouped by folder, depth-first from the root, with a folder's own files before its subfolders and each level by name ("Torre 2" before "Torre 10"). Each file is `<document path="Proyectos / Tres Cruces / Precios.xlsx" updated="2026-10-01">` followed by its text, so the path heads it. When any file is in a folder, one line before them tells the model the path says what a document covers (for example, which project a price list belongs to). The order is stable for the same files, so the block stays cached. The character limits count only the files' text, as before. Reglas y prompt lists the files in this order with their paths.
3. Sends to Anthropic the system prompt and the conversation turns. The system prompt is the platform rules filled from the config, the company instructions, and the knowledge block, and it is cached.
4. The model answers only from that. If a fact is not in the block, it says it does not know and offers the advisor.

Google Drive / Sheets sync, and a Connect Google OAuth flow, are later. MCP is not the plan. Still no RAG.

Conflict rules:

1. For price, typology, delivery, orientation, and availability, the uploaded files win over `siteNotes`.
2. If a fact is missing from both, the bot says it does not know and offers the advisor.
3. Never answer a forbidden topic (for Altamira, future rental yield or guaranteed returns).
4. Never crawl or fetch a URL while answering a lead.

## Conversation

The model writes the reply and extracts data. The engine owns the state.

### Structured output

Every model call returns, through Anthropic tool use (`submit_turn`, built per company from its config):

- `reply` is the text to send.
- `collected` has one entry per collect item key, filled in a few words only with confirmed, unambiguous values stated by the lead's own messages, and null when the turn adds nothing or the answer is still ambiguous or awaiting clarification (never provisional placeholders). Values are text (a yes/no item is "Sí"/"No" plus any detail).
- `callTime` is when the lead agrees to a call.
- `intent` is one of `continue`, `qualified`, `not_interested`, `disqualified`. `not_interested` (lead declined) and `disqualified` (lead does not match offering/profile) close a `qualifying` thread and write the CRM with no advisor, while keeping a `to_contact`, `contacted`, or custom sales-stage thread open in `answer` so HubSpot never contradicts `Etapa`.
- `sendFileIds` is an optional array of up to 2 `public` `KnowledgeFile` IDs from `<sendable_files>` to send as WhatsApp media in the same turn, right after the answer: before the last bubble when a turn of several bubbles ends on a question, otherwise after the last bubble. `orderOutboundSteps` in `engine/outbound-order.ts` sets that order and Probar asistente mirrors it. The IDs are always ignored on stop or close paths, and checked against `visibility === "public"` in code.
- `needsHuman` is true for a complaint, an existing purchase, or something only a person can answer.
- `callNow` is true when the lead wants to talk to a person now or asks to be called ("llámenme", "quiero hablar con alguien"). See [A lead who wants to talk now](#a-lead-who-wants-to-talk-now).
- `forbiddenTopic` is the forbidden topic the lead asked about or the reply would touch, copied from the config's list (which is the schema's enum), and otherwise null. Any non-empty value counts as flagged.
- `summary` is two to five short bullets for the advisor, saying what happened and what the lead wants. It is rewritten every turn from the whole conversation (the previous one is in the turn context) and stored on the thread (`Thread.summary`, capped at 1,200 characters). An empty one keeps the previous.

The engine moves the state from those fields. The model never sets the state directly. Required items remain a hard prerequisite (`qualified` cannot skip missing required items), and when required items are stored the engine waits for `intent: "qualified"` or a `callTime` before moving to `to_contact` (so a lead still clarifying fit is not promoted prematurely). Values under keys the company does not have are ignored.

The system prompt has two blocks. The first (platform rules filled from the company config, the company instructions, all knowledge documents) is identical across turns, so it carries Anthropic's cache breakpoint. The second is per turn: the lead's local time, business hours, each item with what is known, the summary so far, and the next step the engine wants (for example, "ask naturally about one thing still missing: Presupuesto [budget] (required)"). History is the last 40 messages. The call has a 25-second timeout. An invalid tool call is retried once before it counts as a model failure.

### States

A thread carries three separate things. The panel shows the last two. The first is the engine's.

**Conversation step** (`Thread.state`, internal). It decides what the prompt asks next and when HubSpot is written:

1. **Greeting.** Welcome, then start finding out the items.
2. **Qualify.** Find out the company's items (for Altamira, interest, budget, and whether they know the projects), in whatever order the conversation allows.
3. **Answer.** Reply to repeated questions from the knowledge block. Stay here while they ask.
4. **Handoff.** Ask when an advisor can call. Once a call time is captured, write the CRM (the handoff write; the contact already exists from the first message). Later messages go back to Answer.
5. **Closed.** No interest. Write the CRM, and do not assign an advisor.

**Lead stage** (`Thread.stage`, stored as string, configured in `config.stages`), for the sales team. Every company keeps 6 read-only system base stages plus up to 10 custom company stages (editable name, color, and order; treated as sales-owned). The bot only moves stages forward; a person can set any configured stage, in any direction, from the stage picker (see [Changing the stage by hand](#changing-the-stage-by-hand)):

| Stage | Who moves it there |
| --- | --- |
| **Calificando** (`qualifying`) | Every new thread. A person. |
| **Por contactar** (`to_contact`) | The engine, on the turn where every required item is stored and either `intent === "qualified"` or `callTime` is set (same gate with or without required items); or on a `callNow` turn, whatever is missing. `handedOffAt` is the time of the lead message that did it. A person. |
| **Contactado** (`contacted`) | Only a person. |
| **Sin interés** (`not_interested`) | The engine, when the model returns `not_interested` while the lead is Calificando. A person. |
| **Descalificado** (`disqualified`) | The engine, when the model returns `disqualified` while the lead is Calificando (lead does not match profile/offering). A person. |
| **Sin respuesta** (`no_response`) | The sweeper, when a `qualifying` thread has been silent for `config.inactivity.noResponseHours` (if enabled). Returns to `qualifying` (or `to_contact` if ready) when the lead writes back. A person. |
| **Custom stages** (`config.stages`, up to 10) | Only a person. Treated as sales-owned (bot keeps answering without re-qualifying or closing). |

The bot never moves a thread backwards. Once a thread is Por contactar, Contactado, or a custom sales stage, it stays there until a person changes the stage, whatever the lead writes. Even if the lead later says "ya no me interesa", the conversation step stays `answer` (never `closed`) and HubSpot gets an `update` with status derived strictly from `stage` + `needsHuman`, so `Estado` and `Etapa` never contradict each other. A Sin interés or Descalificado lead comes back to Por contactar only if they re-qualify (every required item stored plus `intent: "qualified"` or a newly recorded `callTime`), or `callNow` is set. Turns where the bot stops itself (`needsHuman`, forbidden topic, model failure, non-text) never move the stage.

The turn writes the stage and the conversation step only if the stage and the last stage change are still what it read. So a person who changes the stage while the model is answering wins, even with a round trip back to the same stage. The turn still saves its reply, collected values, and summary, and a thread it greeted leaves Greeting either way.

After the handoff the bot keeps answering. In Por contactar it asks only for a call time when there is none, and never for a required item the config gained since. Otherwise it answers and may remind the lead an advisor will call. In Contactado it answers and asks for nothing. A Sin interés lead that the bot set gets the "came back" step (answer, and ask about what is missing when it fits). One a person set gets no questions.

Threads from before the stage existed were migrated (`20261021090000_lead_stage_and_assignment`). Every thread in Handoff became Por contactar. So did every thread in Answer with a call time and all of its company's required items, which was a handed-off lead who wrote again and which the panel used to show as "Respondiendo". Their `handedOffAt` was set to the last CRM write, or else to the lead's last message. Closed threads became Sin interés, and the rest stayed Calificando. Nobody is assigned and nothing is Contactado.

**Bot activity** is independent of the stage. It is respondiendo, pausado, or requiere asesor. Pausado (`paused`) means a person paused the thread from the backoffice or wrote to the lead from it. Inbound messages are stored but not answered, and resume returns to the step it had. Requiere asesor is `needsHuman` (below). `needsHuman` wins when both are set.

**Assignment.** Advisors are the company's operators. One assignee picker assigns, reassigns, or unassigns a thread, inline in the Conversaciones row and in the thread view. It is Linear-style. It shows the current assignee with initials and name, or Sin asignar, and opens a searchable list with Asignarme first, then the company's active operators, then Sin asignar. Asignarme calls `take`, and the others call `assign`. Choosing Contactado in the stage picker records who and when, and assigns the thread to that operator if nobody had it (above). Assignment works at any stage. An archived operator cannot be assigned (400 `assignee_archived`) and is not in the picker. Threads already assigned to them show the assignee as archived until someone reassigns them. Deleting an operator leaves their threads unassigned.

A platform admin in support access has no operator row in the company. The picker does not offer them Asignarme (and `take` is a 400 `no_operator`), but picking an operator works. A stage change records their email with no operator id. Every one of those writes is in `AdminAuditEntry`, like other support-access writes.

#### Changing the stage by hand

There is one stage picker, in the same Linear style as the assignee picker. It shows the current stage with its colour dot and opens a searchable list of Calificando, Por contactar, Contactado, and Sin interés. It sits inline in the Conversaciones Etapa column (choosing does not open the thread) and in the thread's Seguimiento. It replaced Marcar contactado. There is no confirmation, since every move can be undone. The route is `POST /internal/threads/:id/stage` with `{ stage }`. Choosing the current stage is a no-op.

What a manual move writes, besides the stage:

- **Who and when.** The thread gets `stageChangedAt`, `stageChangedById`, and `stageChangedByEmail` for the last change. A bot move sets the time and clears the person, so the panel says "el asistente". One `LeadStageChange` row is written (from, to, operator id, email, support access, time). Seguimiento shows the last change as "Cambio de etapa".
- **Contactado** records `contactedAt`, `contactedById`, and `contactedByEmail`, and assigns the thread to that operator if nobody had it (an existing assignee is kept). Leaving Contactado, to any stage, clears the three.
- **Handoff time.** Moving to Por contactar keeps `handedOffAt` if the thread has one, so undoing Contactado keeps the lead's place in the queue. Otherwise it sets it to now (end of the queue). Calificando and Sin interés clear it. Contactado keeps it.
- **Conversation step** (`stateForManualStage`), so the next turn behaves like the stage. Calificando always goes to Qualify (unless the thread is still in Greeting). Closed stages go to Closed. Sales stages reopen a Closed thread in Answer and keep any other step. A thread nobody has answered yet stays in Greeting.
- **HubSpot.** A CRM write is queued like any stage change. The pending action is kept if one was waiting, else it is `update`. The property's Etapa line names who picked the stage and when.
- **Audit.** Through support access the change records the admin's email with no operator id, and the request is in `AdminAuditEntry` like every support-access write.

The write happens only if the stage and the last change are still what the request read. If a turn or another person changed it in between, the API answers 409 `stage_changed` and the panel shows the reason.

How the bot continues after a manual move (it only moves forward, from wherever the person put it):

| Stage set by a person | What the bot does next |
| --- | --- |
| Calificando | Asks for the required items still missing (or finishes clarifying fit if all required items are stored). Once every required item is stored and the model returns `qualified` or a `callTime` is recorded, it moves the lead to Por contactar again, at the end of the queue. To keep a lead out of the queue, use Sin interés or Contactado. |
| Por contactar | Asks only for a call time if there is none; otherwise answers and may remind them an advisor will call. |
| Contactado | Answers and asks for nothing. |
| Sin interés | Answers and asks for nothing (no items, no call time). Comes back to Por contactar only if the lead re-qualifies (required items stored plus `qualified` or a new `callTime`), or asks for a person (`callNow`). |

### Rules

- Inbound text is stored as-is.
- Inbound voice notes use Kapso's built-in transcript (`message.kapso.transcript`) when available and are answered by the LLM; inbound images are downloaded into storage and passed to Anthropic Vision (`image` content blocks). Audio without a transcript, stickers, or unsupported media get `messages.nonText` asking the lead to type. When WhatsApp reports the lead's message as unavailable (Meta error 131060, delivered by Kapso as `type: "unsupported"` with that code), the message is stored with type `unavailable` and the lead gets `messages.unavailable` asking them to resend it. Kapso media URLs may redirect (ActiveStorage → R2); the downloader follows up to 3 redirects, revalidates each hop against the media host allowlist, and sends `X-API-Key` only to Kapso's API origin.
- Optional automatic 24-hour follow-ups (`config.followUp`: `enabled`, `delayHours` 1–20, `maxCount` 1–2) are run by the sweeper for silent `qualifying` threads inside WhatsApp's 24-hour reply window (with safety margin). Each follow-up is generated contextually by the LLM, increments `Thread.followUpCount`, and resets to 0 when the lead writes back.
- Optional automatic post-24h template follow-up (LUI-55, Dec 2026; `config.postWindowFollowUp`: `enabled`, `delayHours` 25–168, `sendStartHour` 0–23, `sendEndHour` 1–24, `template` with `name`, `language`, `bodyPreview`, `leadNameFallback`; off by default, and older configs read as off). Once the 24-hour window has closed, the sweeper sends one approved WhatsApp template, never model text, to a silent thread in `qualifying` or in `no_response` that the assistant set (no person in `stageChangedBy*`). It needs a lead who wrote (`lastInboundAt`), the assistant or company speaking last, no unhandled inbound message, the thread not paused or `needsHuman`, the company not paused or archived, and `lastMessageAt` between `delayHours` and `delayHours + 72` hours ago (`POST_WINDOW_CATCHUP_HOURS`), so nights and weekends catch up but turning it on never writes to old threads. It sends only inside `[sendStartHour, sendEndHour)` in `config.timezone`. At most one per silence (`Thread.postWindowFollowUpCount`, reset by the lead's next message). Only approved, body-only templates with no variable, or one variable filled with the lead's WhatsApp name, else `leadNameFallback`; a lead with neither is skipped for that silence. The sweeper reads the template from Kapso once per company per tick, only inside the sending hours with a thread due, and after a missing, unapproved, or unreadable template waits 15 minutes before asking again. Transient WhatsApp errors retry on the follow-up backoff (5, 15, 60 minutes; `postWindowFollowUpAttempts`, `postWindowFollowUpNextAttemptAt`) while inside the catch-up window; then, or on a permanent error, one failed `template` message is stored and reported. A sent template is a `template` message with no sender, keeps the stage and the assistant on (so a reply is answered, and Sin respuesta returns to Calificando), queues a HubSpot write when HubSpot is on, and Métricas bills it as a template. Reply, manual send, Business App echo, and a person's stage change clear a pending retry. Configuración → Seguimiento shows Meta's per-send cost (about USD 0.085 per marketing template in Uruguay).
- Duplicate webhook deliveries are ignored by WhatsApp `message.id` uniqueness.
- A lead who writes on the API number gets the greeting.
- A lead who fills a form gets one approved welcome template, then the same flow. A HubSpot workflow calls `POST /hooks/crm/form-lead` with the contact's phone, and the backend sends the template. The company pays Meta for that send.
- WhatsApp only allows free-form replies within 24 hours of the lead's last message. Outside that window, only approved templates can be sent. The only automatic send after that window is the optional post-24h template above.
- Leave Qualify only after every required item is stored (`Thread.collected`, keyed by item key), or on `callNow`. "No" is an answer. Optional items never hold the handoff. There is no numeric budget minimum in code. `intent` `not_interested` closes the thread even if an item is still open. `intent` `qualified` without the required items does not leave Qualify.
- Once the required items are stored, the thread is in Handoff and the bot asks for a call time. The turn that stores the call time (with the required items) queues the handoff write. Any other turn that changes what HubSpot shows queues an update.
- A lead who writes again after Closed or Handoff reopens the same thread in Answer (the conversation step). The thread keeps its history and its lead stage. A Por contactar thread stays Por contactar, and the panel marks it "Escribió de nuevo" (`lastInboundAt` after `handedOffAt`, or after `contactedAt` once contacted). If that same turn is the one that first completes the required items and `callTime`, it still finishes the handoff and writes the CRM. A later message does not write the CRM again.
- A new answer replaces the stored one (a lead may correct their budget). An empty field never erases one.
- History sent to the model always starts with the lead. When the first turn left is the company's side, a note opens it: a form lead's history says the lead filled in a form (the welcome came first), and a WhatsApp lead's says earlier messages are not shown (the history limit cut them, or a blank lead message had no turn).
- Messages that arrive while the thread is paused or waiting for a person are stored and marked handled. Resuming does not make the bot answer them. It answers from the next message (and sees them in the history).
- There are two WhatsApp worlds. The bot lives on the company's API number, and advisors keep their own personal WhatsApp numbers. The bot never lives on those phones. Advisors may optionally reply to a lead from the bot number inside the panel ([below](#an-advisor-writes-from-the-panel)), and answering from their personal phone is still fine. The panel never connects a personal number.

### An advisor writes from the panel

Luis asked for this on 22 Oct 2026, so advisors do not have to use their own phones. The thread view has a composer under the conversation. It sends from the company's number through the same Kapso path the bot uses (`Channel.sendText`). The route is `POST /internal/threads/:id/messages` with `{ body }`.

- **Text only.** Up to 4,096 characters (WhatsApp's limit), trimmed. Empty is a 400. Formatting is WhatsApp's own markup, sent as typed: `*bold*`, `_italic_`, `~strikethrough~`. The composer has a button for each, and Ctrl/Cmd+B, Ctrl/Cmd+I, and Ctrl/Cmd+Shift+X. They wrap the selection (spaces at its edges stay outside), or remove the markers when it is already wrapped. With nothing selected they insert the pair. Enter sends, and Shift+Enter is a new line. On a touch screen (no hover, coarse pointer) the keyboard has no Shift+Enter, so Enter is a new line and the send button sends. Every bubble in the panel (lead, assistant, advisor) renders that markup the way WhatsApp does. A marker counts only next to a space, punctuation, or the line's edge, and never across lines.
- **24-hour window.** Free-form text is allowed only within 24 hours of the lead's last inbound message (`isWithinReplyWindow`, the same check the bot uses). The composer shows the time left while the window is open. Once it closes, or for a lead who never wrote (like a form lead with only the welcome), the composer is disabled with a Spanish explanation and an Enviar plantilla button (see [Templates from the panel](#templates-from-the-panel)). The API enforces the window for free text, with 409 `reply_window_closed`, and nothing is sent or changed.
- **It takes the thread over** before the send. A bot turn that is answering at that moment drops its reply, because the turn re-reads `paused` right before it sends. The takeover does four things. The assistant is paused (`paused`, keeping an earlier `pausedAt`). A `needsHuman` flag is cleared, so "Requiere asesor" becomes "Pausado". Lead messages waiting for the bot are marked handled. A thread nobody had is assigned to the sender (an existing assignee is kept). The stage, its last change, and `handedOffAt` never change. The bot comes back only with Reanudar asistente.
- **Who sent it.** The message keeps `sentByEmail`, `sentById` (null through support access, or once the operator is deleted), and `sentBySupport`. The bubble says `Enviado por <name>` (the email's local part, as the assignee picker shows operators). Through support access it shows the admin's email with "(administrador)". The assistant's bubbles say "Asistente". A platform admin can send through support access. That is audited in `AdminAuditEntry` like any write, and since they have no operator row, the thread is not assigned. An archived operator gets 403, as on every route.
- **Delivery.** The message keeps WhatsApp's id, so the existing receipts move its ticks. A send that WhatsApp (or a missing Kapso setup) refuses is stored with `status` failed and the reason in `Message.error`, shown under the bubble. The takeover still applies. Bot sends that fail keep their reason there too.
- **HubSpot.** The transcript in the property labels these lines `Asesor <name>` (the email through support access). Sending does not queue a write by itself. The property is rewritten under the existing rules (the next turn that changes something, a stage change, needsHuman, and so on), and that write includes every message.
- **The prompt.** When the bot resumes, history keeps advisor messages on the company's side (the assistant role) with the label `[Sent by a human advisor, not by you]`. A platform rule ("Messages from advisors") tells the model those lines are the company's word. The model must never contradict them, must not repeat their questions or ask again for what the lead already told the advisor, and must never write the label itself. The advisor's name and email are not sent to the model.
- **From the WhatsApp Business App.** On a Coexistence number the team can also write from the phone app. Kapso reports those messages, and LeadScope stores them as outbound messages with `sentFromWhatsappApp` and takes the thread over the same way, except that nobody is assigned, because the app does not say who wrote. A lead the company writes to first gets a new paused thread, and HubSpot gets the contact when the lead writes. A late report never replaces the preview of a newer message. The bubble says "Enviado desde WhatsApp Business", the HubSpot transcript says `Asesor (WhatsApp Business)`, and the prompt gives them the advisor label. Media with no file name gets a note in the prompt (for example `[Sent a voice note]`). Métricas counts the thread as handled by a person and leaves these messages out of the WhatsApp service-message estimate, since they do not go through the Cloud API. A thread the company opened from the app is not a lead in Métricas until the person writes back (WhatsApp threads with no inbound message are left out of the cohort). If that person then arrives through the form, the thread becomes a form lead. Métricas still dates such a lead from the company's first message. When an echo gives a BSUID-only lead its phone number, HubSpot gets an update, as on the inbound path. Images and documents are copied to storage when Kapso offers a download, up to 15 MB.

### Templates from the panel

LUI-54 (Dec 2026). Outside the 24-hour window WhatsApp only delivers approved templates, so the closed composer offers Enviar plantilla.

- **Listing.** `GET /internal/whatsapp/templates` reads the number's WhatsApp Business Account from Kapso (Get phone number), then Meta's List message templates through Kapso (`/meta/whatsapp/v24.0/{waba}/message_templates?limit=100&status=APPROVED`, following `paging.cursors.after` for up to 5 pages). Only `APPROVED` templates are kept by default; `?includeAll=true` omits Meta's status filter so Configuración → Integraciones → WhatsApp (Kapso) can display pending, paused, rejected, and disabled templates too (approved first, then pending, then the rest, sorted by name and language). `integrations/whatsapp/templates.ts` parses each one once into `WhatsAppTemplate` (name, language, status, category, header, body and footer text, body variables with Meta's examples, `unsupportedReason`). Positional variables are ordered by number; named ones (`parameter_format: NAMED`) keep their order and are sent with `parameter_name`. With no Kapso key or number and `ALLOW_FAKE_INTEGRATIONS`, sample templates are returned; otherwise 400 `whatsapp_not_configured`. Kapso's 401/404 come back as 400, 429 as 429, and the rest as 502, with reasons in Spanish. Configuración → Integraciones → Formularios also reuses the approved list to pick a zero-variable welcome template.
- **What can be sent.** Only body text variables are filled from the panel. A template with a media header, a header variable, a URL button with a variable, a button that needs data at send time (copy code, OTP, flow, catalog), a carousel, or a limited-time offer is listed with its reason and cannot be picked.
- **Sending.** `POST /internal/threads/:id/templates` with `{ name, language, parameters? }` works whether the window is open, closed, or the lead never wrote. The template is looked up again among the approved ones (400 `template_not_found` or `template_unsupported`). Values are cleaned the way Meta requires (no newlines, tabs, or 4+ spaces in a row; error 132018), and a missing, empty, or over-1,024-character value is a 400 `invalid_template_parameters`, before anything changes. Then the thread is taken over exactly like a text reply, and the template goes out through `Channel.sendTemplate` with Meta's `body` component.
- **Storage.** The message is `type: "template"`, its body the rendered header, body, and footer, with who sent it. The bubble says "Plantilla". Only a template that opens the conversation with no sender (the automatic form welcome) says "Plantilla de bienvenida"; the automatic post-24h template says "Plantilla". A refused send is stored as failed with the reason. A successful send queues a HubSpot write when HubSpot is on, and Métricas bills it at the template price.

### Internal notes and lead edits

Added 7 Dec 2026. Respond.io and HubSpot let a team leave notes on a conversation and fix a contact's details; LeadScope had neither.

- **Internal notes.** Notas internas is a section of the Lead panel, under Resumen, so notes stay in view however long the conversation gets (Luis's call on 7 Dec 2026; a first version with composer tabs and notes inside the chat was dropped). It has a box to write a note and the notes newest first, as grey cards (the app's neutral tokens) with the author (`operatorName`, or the admin's email with "(administrador)"), day and time, and "editada" when changed. The conversation shows only a small marker where each note was written ("vicky dejó una nota interna · 18:44"); clicking it opens the Lead tab below `lg` and scrolls to the note, whose background briefly tints blue and fades. The composer only writes to the lead. A note is stored in `ThreadNote`, apart from `Message`, so it never reaches the lead, the model's history, follow-ups, Métricas, or the HubSpot property. It does not pause the bot, assign the thread, or need the 24-hour window. Up to 4,000 characters, trimmed. Enter saves, Shift+Enter is a new line (on touch, Enter is a new line); editing a note saves with Ctrl/Cmd+Enter and Esc cancels. Only the author (matched by email, so it survives the operator row being deleted) edits or deletes a note; a platform admin in support access can change any note, audited like any write. Others get 403 `not_note_author`.
- **Lead edits.** Contacto and Datos del lead in the Lead panel each have Editar. A person can change the name, the email (validated), the preferred contact, and each collected item (empty clears it; keys the config no longer has can be corrected or cleared, never added). Only changed values are sent, so a turn the bot wrote meanwhile is kept. The stage, conversation step, bot activity, and assignee never change: the next turn reads the stored values. With HubSpot on, a change queues the usual contact update, which rewrites the long-text property (its "Nombre" and "Email" lines); the contact's own `firstname`, `lastname`, and `email` are still only filled when empty, so edits made in HubSpot are never overwritten. Nothing changed queues nothing. A bot turn that was answering during the edit writes only the values it changed itself, merged into the row in SQL, so the person's edit is kept.
- **Names.** The WhatsApp profile name now only fills an empty `Thread.name`, so a name a person edited (or a form lead's name) stays when the lead writes again. Conversaciones search also matches the email.

### When the bot stops itself (`needsHuman`)

The bot sets `needsHuman` and sends one fixed line from company config. It writes the CRM, so the advisor sees the lead in HubSpot and not only in the panel. Then it stays quiet until an operator clears the flag:

| Cause | Line sent |
| --- | --- |
| The model sets `forbiddenTopic` (the lead asked about one, or its reply would touch one). Reason `forbidden_topic: <topic>` | `messages.needsHuman` |
| The model sets `needsHuman` (a complaint, an existing purchase, or something only a person can answer) | `messages.needsHuman` |
| Anthropic fails, times out, or returns an empty or invalid turn | `messages.fallback` |
| WhatsApp refuses the reply (it is stored as a failed message) | none; the panel shows why |

On the first two paths the model's own reply is never sent. The engine sends the fixed line. The forbidden-topic flag wins over every other field of the turn, and `needsHuman` wins over `callNow`. A lead who just asks for a person is not stopped. That is `callNow`, below.

### A lead who wants to talk now

This was agreed with Fabio on 20 Oct 2026. Some leads will not answer a bot ("llámenme", "quiero hablar con alguien"), and an hour's wait loses them. When the model sets `callNow`:

- The engine moves the thread to Por contactar on that turn, even with required items missing (from Calificando or Sin interés; Por contactar and Contactado stay). `handedOffAt` is that message.
- The call time is stored as "Lo antes posible" (`CALL_NOW_TIME`), in the same `callTime` field the normal path fills, so the Lead panel and HubSpot show it like any call time. A later call time from the lead replaces it.
- The model's reply is sent (it is not a fixed line). The platform rule tells it to say an advisor will contact them as soon as possible and to stop asking for items or a call time. The next-step context says the same on later turns. A number to call right away comes only from the company instructions. There is no setting for it, no business-hours logic, and no number in code.
- The turn queues the handoff write to HubSpot.
- There is no badge and no special order. It is a normal Por contactar thread in the queue (oldest handoff first).
- An email alert to the operators was agreed in the same meeting and is not built yet.

### Processing

- The webhook verifies Kapso's signature with the company's secret, stores the messages (and delivery receipts), and only then answers 200. If the database is down, Kapso retries (twice, over about 50 seconds) instead of the message being lost. After many failures in 15 minutes Kapso pauses the webhook and emails the project members. It has to be turned back on in Kapso.
- Replies wait 5 s after the lead's last message (at most 20 s from the first), so a burst gets one answer. One turn per thread runs at a time. A message that arrives mid-turn gets its own turn right after. If it arrives before the first bubble is sent, the turn drops its reply and asks the model again once with every pending message (both calls count as usage). If it arrives between bubbles, the turn stops sending, skips its files, and leaves the new message to the next turn.
- A database lease on the thread stops two containers (for example during a deploy) from answering the same lead.
- Right before sending, a turn re-reads `paused` and `Company.assistantPaused`. If a person paused the thread, paused the company assistant, or wrote to the lead while the model was answering, the turn sends nothing and saves nothing.
- A company-wide switch (`Company.assistantPaused`, with `assistantPausedAt` and `assistantPausedByEmail`) stops WhatsApp replies and form-lead welcome templates (`welcome: "assistant_paused"`) for that company during incidents or prompt maintenance. Inbound messages are still stored (marked handled), HubSpot still syncs, manual replies and Probar asistente keep working, and per-thread `paused`/`needsHuman` states are preserved. Pausing marks pending unhandled inbound messages handled; resuming does not backfill and answers from each lead's next message.
- A sweeper runs on start and every 30 s. It schedules messages no turn has handled (after a restart, skipping paused and archived companies) and retries CRM writes that are due.
- CRM writes run in the background, outside the turn, under their own lease (`crmLeaseUntil`). A slow or failing HubSpot never delays a reply, and two processes never write (or create) the same contact at once.

### Guardrails

- Forbidden topics (for Altamira, rental yield or guaranteed returns) are a plain-language list in company config (`forbiddenTopics.describe`). The model flags one in `submit_turn` (`forbiddenTopic`) when the lead asks about it or its reply would touch it. The engine then sends `messages.needsHuman` instead of the reply, sets `needsHuman`, and writes HubSpot. There is no regex check on replies (removed Oct 2026). The operator writes topics the way they would explain them to a person. The yield-extraction fixtures in `backend/test/fixtures/` run against the engine and the local fake on every test run, and against the real model with `ANTHROPIC_API_KEY` set. That live run is part of prompt tuning.
- If Anthropic fails or times out, send a short fixed message ("te va a contactar un asesor") and set `needsHuman` on the thread.
- Cap reply length (`maxReplyChars`, 600 for Altamira), cutting at the last full sentence. WhatsApp messages stay short.

## CRM (HubSpot first)

HubSpot is optional per company (`Company.hubspotEnabled`, the switch in Configuración → Integraciones → HubSpot, Nov 2026). While it is off:

- no write is queued from any path below, and the CRM write itself drops a pending one instead of calling HubSpot;
- the sweeper retries nothing, and Reintentar is a 400 `hubspot_disabled`;
- turning it off clears every pending write of the company (`crmPendingAction`, attempts, next attempt, last error);
- thread responses carry `crm: null`, so the list drops its HubSpot column and the Lead panel its HubSpot group.

Turning it on writes nothing by itself. A thread HubSpot never had (`crmSyncedAt` null) is queued on the lead's next inbound message, like a first message, and nothing is backfilled. New companies start off. The migration `20261105120000_hubspot_optional` leaves the column null for existing companies, and the backend sets it on start (`backfillHubspotEnabled`, before the server and the sweeper): on when the company has a HubSpot token, off otherwise. So Altamira stays on.

While it is on, every lead goes to HubSpot, so Altamira has it in its database even if it is disqualified later (20 Oct 2026). A write is queued:

- on the lead's first inbound message (when the thread has never been written and nothing is pending), before the bot answers;
- when a form lead arrives (same condition; the write runs after the welcome template, so the transcript has it);
- after a bot turn that changed what HubSpot shows: the collected fields, the summary, the stage, or the call time;
- on handoff, close, when the bot stops itself (`needsHuman`), and on `callNow`;
- when a person changes the stage in the panel.

A turn that changes nothing writes nothing. LeadScope never changes the HubSpot lead status. Vicky disqualifies by hand (v2 could do it).

Each write:

1. Upserts the contact by phone, normalized to E.164 so a form contact and a WhatsApp contact match. A contact id from the form payload is used directly. Otherwise it searches `phone`, `mobilephone`, and `hs_searchable_calculated_phone_number`, and creates the contact if none matches. A new contact gets the phone, the split WhatsApp or form name (`firstname` and `lastname`), and the form email. An existing contact's name and email are never overwritten. If HubSpot rejects a create because the email exists, the contact it names is updated instead.
2. Writes one long text property (`crm.transcriptProperty`). In order, it holds:
   - the status, from the thread at write time (requiere atención, cerrado sin interés, derivado a asesor, contactado, or en conversación con el asistente);
   - the stage, with who picked it and when if a person did;
   - phone, name, email, and the agreed call time (if any);
   - the reason when the bot stopped itself;
   - the assistant's bullet summary;
   - the collected fields (each item's name and value, in config order, then any value stored under a key the config no longer has);
   - the full transcript, with each line marked "Lead", "Asistente", or `Asesor <name>` for what an advisor wrote in the panel.

   There are no per-field HubSpot properties. Over 65k characters, the header and the latest part of the conversation are kept. With no property configured, only the contact is upserted.
3. Does not use HubSpot's native AI module.

CRM writes go through an outbox on the thread (`crmPendingAction`, the reason, plus `crmRequestVersion`). The text is built from the thread when the write runs, so a newer request replaces an older one and resets the retry count. A write that finishes after a newer request leaves that one pending, and it runs again. The contact id is stored on the thread after the first write, and later writes go to it by id. A failed write is retried with backoff (1 min, doubling, up to 1 h, 12 attempts). The panel shows the error, and an operator can retry it on demand. Writes run in the background (`CrmQueue`) under the CRM lease. The webhook's 200 and the lead's reply never wait for them.

**Record link.** When the token is saved, and on every HubSpot Probar conexión, the backend reads `GET https://api.hubapi.com/account-info/v3/details` and stores `portalId` and `uiDomain` (for example `app.hubspot.com`, or `app-eu1.hubspot.com` for an EU account) on the company. A rejected token clears them, and removing the token does too. A thread with a contact id then gets `crm.url`, `https://<uiDomain>/contacts/<portalId>/record/0-1/<contactId>` (0-1 is HubSpot's object type id for contacts). The link is built only for a numeric portal and contact id and a `app[-<region>].hubspot.com` host, otherwise it is null. The Lead panel shows it as Abrir en HubSpot.

**Setup.** LeadScope does not create the long-text property. The company creates it by hand (Contact object, Multi-line text) and types its internal name in Configuración → Integraciones → HubSpot. The private app needs `crm.objects.contacts.read` and `crm.objects.contacts.write`. Reading the property works with `crm.objects.contacts.read`, so no `crm.schemas.*` scope is needed.

How the advisor is notified (owner, task, or both) and the exact property names are decided at kickoff, once Luis has HubSpot access.

## Integrations

Configuración → Integraciones has one section per provider, so an operator sets each one up in one place. Each has what it needs, a Spanish guide, and Probar conexión. A test checks something real at the provider and never sends a message to anyone. It answers `{ ready, checks }`, one line per check (`ok`, `warning`, `error`, `skipped`) with a Spanish label and reason, the same shape as the WhatsApp check. `ready` means every check is `ok` or `warning`.

| Section | Holds | Probar conexión |
| --- | --- | --- |
| WhatsApp (Kapso) | Phone number ID, Kapso API key, webhook URL (copy), webhook secret | The three values, then Kapso's phone health and list webhooks (unchanged). |
| Formularios | Form-lead hook URL (copy), form-lead secret, the welcome template (config) | The secret is set. With a welcome template, Kapso's Get phone number (`/platform/v1/whatsapp/phone_numbers/{id}`) gives the WhatsApp Business Account, and List message templates (`/meta/whatsapp/v24.0/{waba}/message_templates?name=`) must have it in that language, approved. Without the Kapso key or number id it is skipped. With the welcome off it is a warning. |
| HubSpot | The switch, access token, long-text property (config), the account | Account info (token valid), private-app token info (`POST /oauth/v2/private-apps/get/access-token-info`, both contact scopes), and `GET /crm/v3/properties/contacts/{name}` (exists, `type` string; single-line text is a warning). No property is a warning. Read-only; saves the account. With the switch off it still runs, with a warning. |
| Anthropic | API key, model (config) | `GET /v1/models/{model}` with the key (Models API, free, accepts aliases). 401 is a wrong key, 404 a model the key cannot use. |

The checks are `POST` so that, through support access, they are audited like any write (the HubSpot one also saves the account). They use the saved values, so the panel asks to save a draft before testing. Tests replace the outgoing calls through `Integrations.kapsoFetch`, `hubspotFetch`, and `anthropicFetch`.

## Data model (Prisma)

Every table below except `Company` has `companyId`. The schema is `backend/prisma/schema.prisma`.

- **Company.** Slug, name (the company's name everywhere, prompt included; edited in Configuración → General and versioned), config (JSON, validated by `companyConfigSchema`), instructions (Markdown, stored raw), encrypted secrets, WhatsApp phone number id, `hubspotEnabled` (null only until the start-up backfill), `hubspotPortalId` and `hubspotUiDomain` (from HubSpot's account info, for the record link), `assistantPaused` / `assistantPausedAt` / `assistantPausedByEmail` (company-wide pause switch, not versioned), archived at.
- **CompanySettingsVersion.** One saved config, instructions, company name, or WhatsApp phone number id. It holds the kind, the value, who saved it (`createdByEmail`, null for the first version), whether it came through support access, the version it restored (if any), and when. The newest of each kind is what the Company row holds.
- **Operator.** Email, Supabase Auth user id (linked when invited, or on first login), companyId, archived at, last invitation sent at, and last invitation error. Maps a login to a company. Email and Supabase user are unique per company, so one login can have a row in several companies.
- **KnowledgeFolder.** Parent folder (null at the root; deleting a folder deletes what is inside it), name, lower-cased name (unique among the folders of one parent).
- **KnowledgeFile.** Folder (null at the root), name, lower-cased name (unique per folder, so the same name in the same folder replaces), format, MIME type, size, SHA-256, extracted text, character count, uploaded by.
- **Thread.** Unique on (companyId, phone). It holds:
  - lead phone (E.164) and WhatsApp id, WhatsApp name, form email, source (`whatsapp` / `form`);
  - state (the conversation step), `stage` (lead stage), and `handedOffAt`;
  - assignee (`assignedToId`, `assignedAt`; set null when that operator is deleted);
  - `contactedAt`, `contactedById`, and `contactedByEmail` (kept when the operator is deleted, and the admin's email through support access);
  - the last stage change (`stageChangedAt`, `stageChangedById`, `stageChangedByEmail`; no person when the bot made it);
  - `paused`, and `needsHuman` with its reason;
  - `collected` (JSON, item key to text; threads from before Oct 2026 were migrated to the keys `interest`, `budget`, `knowsProjects` with "Sí"/"No");
  - `summary` (the model's bullets), call time, last inbound at (for the 24-hour window), last message at and preview (for the list), and the processing lease;
  - follow-up tracking: in-window (`followUpCount`, `lastFollowUpAt`, `followUpAttempts`, `followUpNextAttemptAt`) and post-24h template (`postWindowFollowUpCount`, `lastPostWindowFollowUpAt`, `postWindowFollowUpAttempts`, `postWindowFollowUpNextAttemptAt`);
  - the CRM contact id and outbox (`crmPendingAction`, `crmRequestVersion`, the CRM lease `crmLeaseUntil`, attempts, next attempt, last error, synced at).
- **Message.** Thread id, direction, WhatsApp type, body (or caption), WhatsApp message id (unique), delivery status from Meta's receipts, `error` (why WhatsApp refused it at send time), `handledAt` (inbound: when a turn took it), who wrote it in the panel (`sentByEmail`, `sentById` set null when that operator is deleted, `sentBySupport`; all empty for the assistant, templates, and the lead), `imported` (brought in by Kapso history sync: left out of the WhatsApp spend estimate; an outbound one is labeled as a person's in the prompt, "Empresa (historial)" in HubSpot, and "Enviado fuera del panel" on the bubble), sent at.
- **ThreadNote.** An internal note on a thread: company, thread, body, author id (null through support access or once deleted), author email, support access, created and updated at. Never part of messages, the prompt, metrics, or HubSpot.
- **LeadStageChange.** A stage a person picked: thread, from and to, operator id (null through support access or once deleted), email, support access, time. The bot's own moves are not logged here.
- **LlmUsage.** Thread id (null for a Probar asistente turn), model, input/output and cache read/write tokens, latency. Used to see cost per company.
- **AdminAuditEntry.** A write a platform admin made inside a company through support access, or to a company from Empresas. It holds the admin email, company id (null once the company is deleted) and slug, method and path, response status, and time.

## Backend routes

- `POST /webhooks/kapso/:companySlug`. Kapso v2 events (`whatsapp.message.received`, and `whatsapp.message.sent/delivered/read/failed` for receipts), single or batched. Verified with the company's `kapsoWebhookSecret` (`X-Webhook-Signature`, hex HMAC-SHA256 of the raw body). It returns 401 without a valid signature or while the company has no secret, 404 for an unknown slug, and 200 with nothing stored for an archived company. Events whose `phone_number_id` is not the company's number are ignored.
- `PUT /internal/integrations/hubspot`. Body `{ enabled }`. The HubSpot switch. Off clears the company's pending CRM writes. Returns `hubspot` (`enabled`, `portalId`, `uiDomain`).
- `POST /internal/integrations/hubspot/check`, `.../anthropic/check`, `.../forms/check`. Probar conexión for each provider (see [Integrations](#integrations)). `{ ready, checks }`, plus `account` for HubSpot and `formLeadPath` for Formularios. They never return a secret.
- `GET /internal/whatsapp/connection-check`. Probar conexión. It checks the company's saved phone number id, Kapso key, and webhook secret, then Kapso's phone health and webhook list for that number. It never returns a secret.
- `POST /internal/whatsapp/sync-history`. Sincronizar historial (see [WhatsApp through Kapso](#whatsapp-through-kapso)). Returns `{ conversationsFound, threadsCreated, threadsUpdated, messagesImported, messagesSkipped, pagesFetched, truncated, rateLimited }`. 400 `whatsapp_not_configured` without the phone number id or Kapso key; Kapso's 401/404 answer 400, its 429 answers 429, and anything else 502, each with a Spanish message. Audited like any write through support access.
- `POST /hooks/crm/form-lead/:companySlug`. The form-lead trigger from the company's CRM workflow. The secret goes in `X-LeadScope-Secret` (or `Authorization: Bearer`). It accepts HubSpot's "Send a webhook" body as is (`phone` / `mobilephone`, `email`, `firstname`, `lastname`, `hs_object_id`). It sends the welcome template only to a thread with no messages yet.
- `GET /internal/me`. The signed-in email. With an operator row, it returns that operator, the company picked with `X-Company-Id` (or the oldest active one), `companies` (the login's active companies, by name), `platformAdmin`, and `supportAccess: false`. A platform admin with no operator row gets `operator: null`, `company: null`, and `platformAdmin: true`. A platform admin who sends `X-Company-Id` gets that company and `supportAccess: true`. Anyone else with no operator row gets 403.
- `GET /internal/companies?status=active|archived|all`. Platform admin only, with or without an operator row. Companies (name, slug, operators, created at, archived at), `active` by default. No secrets, no threads.
- `POST /internal/companies`. Platform admin only, with or without an operator row. Body `{ name, slug, operatorEmail }`. Writes the company, starter config, and first operator, and invites that operator. Returns the company and the invitation outcome. 409 if the slug is taken. An email that is already an operator elsewhere is linked to its login. Extra fields, including API keys, are ignored.
- `POST /internal/companies/:id/archive`, `.../restore`, `PUT /internal/companies/:id/assistant-paused` (body `{ paused }`, 409 if archived), `DELETE /internal/companies/:id` (body `{ confirmSlug }`). Platform admin only, audited.
- `GET|POST /internal/companies/:id/operators`, `POST .../operators/:operatorId/invite` (resend), `.../archive`, `.../restore`, `DELETE .../operators/:operatorId`. Platform admin only, audited. Add and resend return `{ operator, invite }`, where `invite.status` is `sent`, `linked`, `reset_sent`, or `failed` with a Spanish `message`.
- `GET /internal/threads?stage=&bot=&assignee=&search=&cursor=`. The operator's company threads, 50 per page. `stage` is `all` or a lead stage. `bot` is `all`, `active`, `paused`, or `needs_human`. `assignee` is `all`, `me` (400 `no_operator` through support access), or `none`. Newest activity first, except `stage=to_contact`, which is oldest handoff first. Each thread carries `stage`, `botActivity`, `handedOffAt`, `wroteAgain`, `assignee` (`id`, `email`, `archived`), `assignedAt`, `contactedAt`, `contactedBy` (email), and `crm` (`status`, `contactId`, `url`, `syncedAt`, `lastError`, `retriesExhausted`; null while the company has HubSpot off).
- `GET /internal/threads/summary`. `total`, counts per stage and per bot activity (each set adds up to the total), `mine` (`all`, `toContact`; null through support access), and `unassignedToContact` (the sidebar badge).
- `GET /internal/threads/assignees`. The company's active operators (`id`, `email`, `me`), for the assignee picker.
- `GET /internal/threads/:id`. The thread (with `collected` and `summary`), `fields` (the company's items in config order with the lead's value, then values under keys no item has anymore, with `required: null`), and messages.
- `POST /internal/threads/:id/pause`, `.../resume`, `.../clear-needs-human`, `.../crm-sync` (retry a failed CRM write).
- `POST /internal/threads/:id/take` (assign to me, the picker's Asignarme), `.../assign` (body `{ operatorId }`, null to unassign; another company's operator is a 404, an archived one a 400), and `.../stage` (body `{ stage }`, any stage in any direction; the current stage is a no-op; 409 `stage_changed` if it changed since it was read). Each thread also carries `stageChange` (`at`, and `by` as an email, or null for the assistant).
- `POST /internal/threads/:id/messages`. An advisor writes to the lead (body `{ body }`, 1 to 4,096 characters) through the company's number. It pauses the bot, clears `needsHuman`, assigns a thread nobody had to the sender, and never touches the stage. 409 `reply_window_closed` outside the 24-hour window. Returns 201 with the thread and the message (a refused send is `status: "failed"` with `error`). Messages in `GET /internal/threads/:id` carry `error` and `sentBy` (`email`, `support`, or null). See [An advisor writes from the panel](#an-advisor-writes-from-the-panel).
- `POST /internal/threads/:id/notes` (body `{ body }`, 1 to 4,000 characters; 201 with `note`), `PATCH /internal/threads/:id/notes/:noteId` (same body), `DELETE /internal/threads/:id/notes/:noteId` (204). Author only, or a platform admin through support access (403 `not_note_author`). `GET /internal/threads/:id` also returns `notes`, oldest first, each with `author` (`email`, `support`). See [Internal notes and lead edits](#internal-notes-and-lead-edits).
- `PATCH /internal/threads/:id`. Body `{ name?, email?, callTime?, collected? }`; null or empty clears a value, a left-out field stays. `collected` is by item key (400 `invalid_collect_key` for a key the company never had and the thread does not hold). Returns the thread and `fields`. Queues a HubSpot update when something changed and HubSpot is on.
- `DELETE /internal/threads/:id`. Delete a lead's thread and messages on request.
- `GET /internal/knowledge/files` (every folder and file, flat, each with its `parentId` / `folderId`, with usage and limits), `GET /internal/knowledge/files/:id` (with the text), `POST /internal/knowledge/files` (upload; multipart `file` and optional `folderId`, empty for the root; the same name in that folder replaces), `PUT /internal/knowledge/files/:id` (replace, in the same folder), `PATCH /internal/knowledge/files/:id` (body `{ name?, folderId? }` to rename, keeping the extension, or to move; null is the root), `DELETE /internal/knowledge/files/:id`.
- `POST /internal/knowledge/folders` (body `{ name, parentId? }`), `PATCH /internal/knowledge/folders/:id` (body `{ name?, parentId? }` to rename or move; 400 `folder_cycle` into itself or a folder inside it), `DELETE /internal/knowledge/folders/:id` (with everything inside; returns `deletedFolders` and `deletedFiles`). A name already in the destination is a 409 `name_taken`. Another company's folder is a 404.
- `GET /internal/secrets`. Whether each company secret is set, and the last 4 characters when that does not reveal the whole value.
- `PUT /internal/secrets/:name`. Replace one secret (`anthropicApiKey`, `kapsoApiKey`, `kapsoWebhookSecret`, `hubspotAccessToken`, `formLeadSecret`). Body `{ "value" }`. An empty value is rejected. A new HubSpot token also reads the account it belongs to (record link); removing it clears that.
- `DELETE /internal/secrets/:name`. Clear that one secret. There is no company id on these routes.
- `GET /internal/settings`. The config, the company's name (`companyName`), the instructions, the platform rules rendered with that config and name (read-only), `kapsoWebhookPath` and `formLeadPath`, `hubspot` (`enabled`, `portalId`, `uiDomain`), `assistant` (`paused`, `pausedAt`, `pausedByEmail`), and the current version ids.
- `PUT /internal/settings/config`. The whole config, plus optional `companyName` (1 to 80 characters; left out keeps the stored one) and `whatsappPhoneNumberId`. Validated before saving. A 400 carries `error.fields` keyed by dotted path. `assistantName` may be empty (up to 60). Unknown keys, including any attempt at the platform rules, are rejected.
- `PUT /internal/settings/instructions`. Body `{ instructions }` and nothing else.
- `PUT /internal/settings/assistant-paused`. Body `{ paused }`. Company-wide assistant pause switch. Pausing marks pending inbound messages handled; resuming does not backfill. Returns `{ assistant }`.
- `GET /internal/settings/versions`. Config and instruction versions, newest first, with who, when, support access, and which is in use.
- `POST /internal/settings/versions/:id/restore`. Save that version again as a new one. 422 if it no longer passes validation.
- `GET /internal/settings/options`. Choices for the Asistente selects: languages, IANA time zones with their UTC offset, countries with calling codes (from `libphonenumber-js`, the validator's own list), and Claude models (from Anthropic's Models API with the company's key, or a fixed list).
- `GET /internal/settings/prompt`. The assistant's and the company's names (`names`), the cached system block the engine would send, the turn context for a first-time lead, the `submit_turn` tool, the model, and the knowledge totals with `documents` (each file's folder path and characters, in prompt order).
- `POST /internal/assistant-test/turn`. One turn of Probar asistente (see [Probar asistente](#probar-asistente)). Body `{ messages: [{ role: "lead" | "assistant", body }], lead?, leadName? }`: up to 200 messages and 60,000 characters of history, the last one from the lead; the whole JSON body must also fit the panel API's 100 KB limit, which accents and emoji can reach first (413 `body_too_large`; the browser trims the oldest messages to fit). Returns `reply`, `modelReply`, the new `lead` (`state`, `stage`, `collected`, `callTime`, `summary`), `model` (intent and flags), `stoppedReason`, and `usage`. 409 `anthropic_missing` when the company has no Anthropic key. Stores no thread or message: only `LlmUsage` (best effort: if that write fails the reply is still returned, and Métricas misses that turn), plus the usual `AdminAuditEntry` through support access.
- `GET /internal/metrics?from&to[&companyId]`. Métricas for one company (see [Métricas](#métricas)). An operator gets the company the request acts on; a platform admin gets the support-access company, or must pass `companyId` outside one (400 without it). Dates are `YYYY-MM-DD` in the company timezone, default the last 30 days, at most 366.
- `GET /internal/metrics/companies?from&to&status=active|all`. Platform admin only. One row per company with its main metrics, for the comparison table.
- `GET /health`.

Auth is a Supabase JWT on `/internal/*`. Current projects sign access tokens with ES256, and the backend verifies those with the project's JWKS (`SUPABASE_URL`). The legacy `SUPABASE_JWT_SECRET` is used only for HS256 tokens, so a configured secret does not reject an ES256 session. `Sesión inválida o vencida` means that verification failed (signature, expiry, issuer, or audience). It does not mean a missing operator row. Operator rows are linked to their Supabase user on first login and scope threads, knowledge, and secrets to the company the request acts on. `AUTH_MODE=dev` accepts `dev:<email>` and is refused in production. CORS allows only the backoffice origin and the headers `Authorization`, `Content-Type`, and `X-Company-Id`.

Every company query filters by the request's company, and another company's id is a 404. That company is the one in `X-Company-Id` when the login is an active operator there or a platform admin (see [Support access](#support-access)), and the login's oldest active membership without the header. A header for a company the login cannot open is a 403 `company_not_accessible`. Secret writes use that same company and ignore any company id in the body. `/internal/me` and `/internal/companies` also accept a platform admin with no operator row. Anyone else on `/internal/companies` gets 403.

LLM: one module, `backend/src/llm/anthropic.ts`, takes the two system blocks and the messages and returns the parsed fields. Prompt building lives in `engine/`, not inside the model call.

## Backoffice (v1)

Client-side Next.js. Use the App Router for file-based routing and shadcn setup, but do not rely on SSR or Server Components for data. Pages are client components, and React Query talks to the Express backend. Supabase Auth runs in the browser (`@supabase/supabase-js`), and the access token is sent as `Authorization: Bearer …` on backend calls.

The root `/` is a public landing page, not a panel page. Its `page.tsx` is a Server Component that only sets the page metadata (title, description, Open Graph) and renders the client landing from `components/landing/`. See [Landing page](#landing-page).

Pages:

1. **Login** (Supabase email + password, "forgot password"). No public signup. Invitation and reset emails land on `/auth/set-password`.
2. **Conversaciones.** The top has lead stage tabs with their counts (Todas, Por contactar, Calificando, Contactadas, Sin interés). A second line has an Asistente filter (respondiendo, pausado, requiere asesor) and Asignadas a mí (hidden through support access). There is a search by name or phone.

   The list is newest activity first. Etapa (the stage picker, inline; choosing from it does not open the thread) and Asistente are separate columns. Rows also show an "Escribió de nuevo" badge, the last message, Asignado (the assignee picker, inline, with "Tú" for your own and "Sin asignar"; picking from it does not open the thread), and HubSpot status (shown only once there is a write to report; with HubSpot off the column is gone). Por contactar is the advisors' queue, oldest handoff first, with an "Esperando" column for the time since the handoff. When threads need an advisor (`needsHuman`), a notice above the list says how many and filters to them. The sidebar badge counts Por contactar threads nobody has taken. A ? next to the Etapa and Asistente headers opens a tooltip (hover or keyboard focus) that explains that column's values.

   Below the `lg` breakpoint (phones, tablets, or a narrow window with the sidebar open), the table becomes stacked rows. Each row has the lead and time, the phone and "Escribió de nuevo", the last message, then the stage picker, Asistente, the assignee picker, and a HubSpot icon once there is a write (never with HubSpot off). A tap on the row opens the thread, and a tap on a picker only opens the picker. The stage tabs scroll sideways. From `lg` up the table is unchanged.
3. **Thread detail.** The header has the lead, its stage and bot activity (and "Escribió de nuevo"), Pausar / Reanudar asistente, and Eliminar in the overflow menu. Below it is the full conversation, with delivery ticks, WhatsApp's markup rendered in every bubble, who wrote each outbound one ("Asistente" or `Enviado por <name>`), a refused send's reason under its bubble, and the 24-hour window as a pill. Under the conversation is the composer to write to the lead, with formatting buttons and shortcuts and the time left in the window. Once the window has closed, the composer is disabled and says why.

   The Lead panel has the assistant's summary (bullets), the company's collected fields (how many of the ones needed for Por contactar are in, with optional ones tagged), the call time, contact data, and HubSpot status with Abrir en HubSpot once the thread has a contact (both hidden with HubSpot off). The page fits the window, and each column scrolls inside itself. Nothing sits between the header and the conversation. What needs action goes at the top of the Lead panel, in this order:
   - why the bot stopped, with Marcar como atendida (clears `needsHuman`);
   - that an advisor paused it;
   - Seguimiento, with Etapa, Asistente, and Asignado as separate rows. Etapa is the stage picker, and Asignado is the assignee picker with since when. It also shows the last stage change ("Cambio de etapa", with when and who, or "el asistente"), when the thread reached Por contactar and how long it has waited, and, while Contactado, who marked it contacted and when;
   - a failed HubSpot write, with the error and Reintentar.

   Below `lg` the two columns become Conversación / Lead tabs under the header. The Lead tab carries a dot when the bot stopped or a HubSpot write failed. The badges move to a row under the name, Pausar / Reanudar asistente moves into the overflow menu, and the composer stays at the bottom of the conversation (the viewport resizes with the on-screen keyboard). From `lg` up the layout is unchanged. On a mobile screen the sidebar opens as a sheet and closes when a page is chosen.
4. **Conocimiento.** The operator's company's files in a folder tree, in the same list look. A header row for the root shows Conocimiento, how many files in how many folders, and Nueva carpeta. Then come folders (chevron, the folder, how many files and subfolders it has, the characters inside) and files (format, size, characters, when and who), indented by depth. Folders come first, then files, each by name. A click on a folder opens or closes it (remembered in the browser). A click on a file previews its extracted text.

   Upload with Subir archivos (to the root), with Subir archivos aquí in a folder's menu, or by dropping files from the computer. Dropped on a folder row they go into that folder, and anywhere else on the list they go to the root. The upload rows say where each file went. Drag and drop also moves files and folders: onto a folder row (into it), onto a file row (into that file's folder), or onto the header (the root). The target is highlighted, a closed folder opens after a moment of hovering, and a folder cannot be dropped into itself or a folder inside it.

   Every row's ⋯ menu has the same actions for touch and keyboard. A file has Ver texto, Renombrar, Mover a…, Reemplazar, and Eliminar. A folder has Subir archivos aquí, Nueva subcarpeta, Renombrar, Mover a…, and Eliminar. Mover a… opens a searchable folder picker that marks where the item is and, for a folder, the folders inside it. Deleting a folder with anything inside asks first ("Tiene 3 archivos…", "Eliminar carpeta y 3 archivos"). An empty one goes right away. A strip on top shows the space used, the file count, and the per-file limits. When the content is narrower than 48rem (a phone, or a narrow window), each row keeps the name, with its details on one line under it, and the ⋯ menu, with a smaller indent per level. The header drops the counts. There is no "sync sheet now" button.
5. **Configuración.** A grouped section nav sits on the left (a scrolling row on narrow screens). One section shows at a time, with `?tab=<section>` in the URL. See [Company settings](#company-settings). The groups are:
   - **Asistente.** General has Nombre de la empresa, Nombre del asistente (with a hint that shows how it introduces itself), Idioma, Zona horaria, País de los teléfonos, and Horario para llamadas. Conversación has tone, reply length, and Información a recopilar. Each item there has a name, a key, what to find out, and a switch "Necesario para Por contactar" / "Opcional". A "?" tooltip next to the switch (the same help-tip as the Etapa and Asistente headers) says what it means. The panel description adds that a lead who asks to talk to someone now skips it, and that with none needed, the lead moves to Por contactar once it gives a call time. Items can be reordered and removed. Agregar dato is disabled at 10, with the count shown. A new item's key follows its name until typed. Then come Temas prohibidos (plain-language topics, one per line; no patterns), Mensajes fijos, and Respuestas y límites. These sections split the config form by topic, with one draft across them, errors next to each field, a dot on the section that has them, and one save bar that appears only with unsaved changes. Idioma, Zona horaria, País de los teléfonos, and the model (in Anthropic) are searchable selects, and a saved value that is not in the list stays selectable.
   - **Prompt.** Instrucciones (company instructions as Markdown, with Editar / Vista previa) and Reglas y prompt (the read-only platform rules, both names, and the full prompt in a side panel).
   - **Integraciones.** One section per provider, each a panel with a status pill (Falta N datos, Sin probar, Conectado, Con problemas), Probar conexión with its results above the fields, and a Spanish guide collapsed at the bottom that stays open until the main value is set.
     - **WhatsApp (Kapso):** the Phone number ID, the Kapso API key, the company's webhook URL with a copy button, and the webhook secret.
     - **Formularios:** the form-lead hook URL with a copy button, the form-lead secret (with Generar), a guide for HubSpot's "Send a webhook" workflow, and a second panel with the welcome template switch and fields.
     - **HubSpot:** Usar HubSpot (the switch), the token, the summary property, and the account (id and UI host) once known. The guide covers the private app, the two scopes, creating the property by hand, and where to paste the token.
     - **Anthropic:** the key and the model, with a short guide.

     Secrets are write-only fields that show whether each is set, the last 4 characters when available, and an explicit Quitar. A secret's input opens only on Configurar or Reemplazar. The platform encryption key is not here.
   - **Empresa.** Historial has the history with a filter by kind, and restore. Operadores shows only for a platform admin in support access.

   The old `/integrations` URL redirects to `/settings?tab=whatsapp`. Old tabs still open something sensible: `?tab=assistant` General, `?tab=integrations` WhatsApp (Kapso), `?tab=crm` Formularios, and `?tab=model` Respuestas y límites.
6. **Empresas.** Shown only when `GET /internal/me` says `platformAdmin`, including when `company` is null. It creates a company (name, slug, first operator email, in the Nueva empresa dialog) and lists the companies that exist, with Mostrar archivadas. This is the empty-database setup. No API keys. Each row's menu has Operadores, Archivar / Restaurar, and Eliminar (type the slug). Each active row has Entrar, which opens that company's panel as [support access](#support-access) with the "Viendo como administrador" bar. An operator who is not an admin has no nav item. Opening the URL shows that they have no access, and the API answers 403. A platform admin with no operator row and no entered company does not see Conversaciones, Conocimiento, or Configuración.

7. **Métricas.** See [Métricas](#métricas).
8. **Probar asistente.** See [Probar asistente](#probar-asistente). Only inside a company, like Conocimiento.

The panel sends only what an advisor writes in a thread's composer, from the company's number: free text inside the 24-hour window, or one approved template the advisor picks. Advisors can still answer from their own WhatsApp instead. No bulk sends or automatic follow-ups from the panel.

One shared backoffice serves all companies: one Vercel app, one URL. The operator's company comes from their login (`Operator.companyId`), and the backend filters every request by it. An operator of several companies switches between them in the panel (see [Several companies per login](#several-companies-per-login)). There is no per-company subdomain or branding in v1. A platform admin can list companies and create one without belonging to a company, and enter any of them through support access. Later options on the same app are a subdomain per client and per-company branding.

React Query with polling (every 10 seconds on lists, 5 on an open conversation) is enough at this volume. No realtime subscription in v1.

### Landing page

Added on 27 Nov 2026. `/` used to redirect to Conversaciones. It is now a public page for prospective clients, in neutral Spanish with tú forms.

- **Sections.** A fixed header starts transparent over the full-bleed cobalt hero and morphs into a centered floating pill past `y > 40`, with the logo, the Producto, Control, and Preguntas anchors, the theme button, Entrar or Ir al panel, and Pedir demo. The hero has the eyebrow pill, headline, two buttons (Pedir demo por WhatsApp and Ver cómo funciona), three trust checks, and a frosted-glass miniature LeadScope window that defaults to the Conversaciones table (with filter pills and real columns) and switches to three industry thread views (Inmobiliaria, Logística, Servicios B2B) showing WhatsApp bubbles next to a Lead panel. Producto and Control form a 3-row alternating 50/50 editorial + cobalt frosted-glass checkerboard (Agente IA, Conocimiento, Control y confianza), followed by a 3-column Métricas y HubSpot operational highlights strip. Preguntas frecuentes is a three-item accordion, followed by a dark closing banner and a short founder footer.
- **Links.** Entrar goes to `/login`. Once signed in, the header and footer say Ir al panel and go to `/threads`. Every demo button opens a WhatsApp chat with Luis with a prefilled message (`WHATSAPP_DEMO_URL`), and the footer lists Luis's name, phone (`+34 695 40 3932`), WhatsApp, and LinkedIn (`OWNER_CONTACT`). The page shows no prices.
- **Content.** The copy and the demo data live in `components/landing/landing-data.ts`, typed and apart from the layout in `landing-page.tsx`. The scenarios are illustrations and call no API.
- **Look.** The hero uses a full-bleed cobalt atmospheric gradient with a subtle CSS grid and soft bottom transition into the page surface (white in light mode, `#03040b` in dark mode). The checkerboard pairs clean editorial halves with cobalt frosted-glass panels. The page uses the panel's theme tokens, so it follows light and dark mode and the theme button. The tabs and the accordion work from the keyboard, and smooth scrolling and header transitions respect reduced motion.
- **PWA.** The manifest's `start_url` is `/threads`, so the installed app opens Conversaciones. iOS keeps the start URL from install time, so an installed app that still opens `/` is sent to `/threads`. A signed-out visitor to a panel page still goes to `/login`.

### Probar asistente

Probar asistente, its own sidebar page (`/probar`, after Conocimiento), lets a person chat with the company's assistant as a lead, with no WhatsApp number, to try the prompt, instructions, knowledge, and settings. Every operator has it, and a platform admin through support access. Luis asked for it on 17 Nov 2026, and on 18 Nov asked to move it out of Configuración into the sidebar.

- It uses the saved settings and files, never an unsaved draft.
- The chat state lives in a provider around the whole panel (and in `localStorage`, per company), so a reply on its way still lands after the person opens another page, and a reload keeps the chat.
- The browser keeps the test conversation and the simulated lead state (in `localStorage`, per signed-in email and company id; a message whose reply was on its way when the page closed goes back to the composer) and posts both with each message to `POST /internal/assistant-test/turn`. The backend builds the same system prompt (`loadSystemPrompt`) and turn context as WhatsApp, calls the model through the same `callModel` as `processThread`, and runs `decideTurn`, so stages, collected items, `callNow`, forbidden topics, and the fixed lines behave as they would with a real lead. It sends at most the last `historyLimit` messages, fewer when the oldest must go to fit 60,000 characters of history and the API's 100 KB body limit.
- Nothing is stored as a thread or message, nothing goes to Kapso or HubSpot, and nothing shows in Conversaciones or the badge. `LlmUsage` is written (thread id null), since the company pays for those tokens; Métricas counts them in the Anthropic estimate. That write is best effort: if it fails, the reply still comes back and Métricas misses that turn. Through support access, each turn also gets the usual `AdminAuditEntry`. The browser keeps the chat per signed-in person and company.
- A turn where the real bot would stop (`needsHuman`) shows the fixed line, the reason, and what the model wanted to say, and disables the composer until Continuar (as if a person had attended it) or Nueva conversación.
- The person plays the lead, so their messages sit on the right in the accent bubble and the assistant's on the left (the reverse of a real thread). Before the first message the chat says what the test uses and asks for an optional WhatsApp name for the lead.
- Estado del lead shows the stage, the conversation step, the collected items, the call time, the summary, and the last turn's intent, flags, tokens, and latency. Below `lg` it is a Conversación / Lead tab pair.
- Not simulated: a form lead, attachments, the reply debounce, the 24-hour window, a person changing the stage mid-test, or unsaved settings.

### Métricas

Read-only, from the existing tables, with no migration. The full definitions, API shape, and tests are in `docs/specs/metricas.md`. In short:

- Every operator sees their own company. A platform admin picks a company outside support access, and always sees a comparison table of every company. Reads through support access are not audited, since they write nothing.
- Leads in a range are a cohort by `Thread.createdAt` in the company timezone, counted with their current stage. `LeadStageChange` only has a person's picks, so there is no stage history to count from. "Calificados" is `handedOffAt` set, or stage Por contactar or Contactado.
- Out of hours is a fixed rule (weekdays 09:00 to 18:00 in the company timezone), because `config.businessHours` is free text.
- Time to contact is `contactedAt − handedOffAt` for threads contacted in the range (median, p90, weekly median).
- Snapshot cards ignore the range: the Por contactar queue, threads with `needsHuman` by reason prefix (the reason is cleared once attended, so this is current, not historical), knowledge freshness, and HubSpot pending/failing writes when HubSpot is on.
- Client spend is an estimate: `LlmUsage` tokens at Anthropic list prices (a constant to update by hand), and outbound WhatsApp messages at Meta's Uruguay prices (every template as marketing, replies after 1,000 free a month; failed sends excluded). Kapso is not computed.
- Charts use shadcn's chart component (recharts), with the stage colors as `--chart-1`…`--chart-4`.

Not built: Render and Supabase costs, margins, exports, or alerts.

### Visual style

Shadcn on the `dashboard-01` layout (sidebar, header, content), restyled in Nov 2026 after Revolut Business's admin dashboard and the current Revolut web app (references in the Project store, `internal/revolut-redesign/`). Everything goes through the theme tokens in `backoffice/app/globals.css` and the shadcn primitives in `components/ui`, so pages rarely carry their own colours.

- **Light and dark.**
  - `next-themes` puts `.dark` on `<html>`, and the default follows the system.
  - The header's sun/moon button, the account menu, and the sign-in pages' footer offer Según el sistema, Claro, and Oscuro. The choice is saved in the browser (`localStorage`).
  - The browser and PWA chrome colour follows the chosen theme. The offline page follows the system.
- **Surfaces.**
  - Light: a soft grey canvas (`#f2f3f7`) with white cards.
  - Dark: the Revolut app's near-black canvas (`#03040b`) with a faint navy wash at the top, and navy-tinted surfaces (cards `#12141f`, filled pills `#1d2030`, fields `#202334`).
  - Depth comes from surface steps, not shadows. The sidebar and the page sit on the canvas, and content lives in rounded cards (about 20px). Page content stops at 1400px wide.
- **Sidebar.** The logo glyph sits on a rounded tile (ink in light mode, white in dark), next to the wordmark and the company. Items are 15px regular with 20px icons. The active one is a soft fill with the accent icon. A small collapse icon sits at the right of the logo row and shows while the pointer is over the sidebar (or on keyboard focus). It, or ⌘B / Ctrl+B, collapses the sidebar to a rail of icons with tooltips instead of hiding it. The rail has the logo tile, the item icons (Conversaciones gets a dot while it has Por contactar threads nobody has taken), and the support-access shield (its tooltip names the company, and it goes back to Empresas). Hovering the collapsed logo tile turns it into the expand icon, and clicking it expands the sidebar. The choice is remembered. The support-access bar sits at the bottom. On phones the sidebar is a sheet opened from the header.
- **Header.**
  - The page title is 24px, weight 500.
  - There is no search in the header. Conversaciones has its own pill search at the top of the page, under the header, on every screen size ("Buscar por nombre o teléfono", the `q` parameter). It filters as you type, ⌘K or Ctrl+K focuses it, and Escape clears it. Other pages have no search.
  - On the right is the account avatar. Its menu shows who is signed in, the theme (Según el sistema, Claro, Oscuro), and Cerrar sesión. There is no separate theme button in the header.
  - The sidebar toggle shows in the header only on phones.
- **Controls.**
  - Every button is a pill. The main action is ink on light and white on dark (Revolut's "white pill"). Secondary and outline actions are filled pills in dark mode (white with a hairline in light mode).
  - There are two accent pills: `accent` (solid, for example Ver on the "espera a un asesor" notice) and `soft` (tinted).
  - Inputs and selects are filled fields (about 12px corners) with an accent focus ring. Menus, pickers, and dialogs are rounded popovers.
- **Accent.** Cobalt `#494fdf` in light mode and periwinkle `#6b7fff` in dark. It is used for links (for example "Ver más conversaciones"), focus, switches, the active nav icon, empty-state icons, and the bubbles of the company's messages in a thread.
- **Status colours.** `status-ok` (teal), `status-warning` (orange), and `status-info` (blue) are tokens per theme. Red is `destructive`.
- **Conversaciones list.**
  - It follows Revolut's transaction lists. The stage filters, Asignadas a mí, and the Asistente filter sit in the card's top bar.
  - Rows are zebra bands with a rounded hover strip, and the header text is muted.
  - Each lead has a 40px solid-colour initials avatar (the colour is fixed per name) with a corner badge for where it came from: a message icon for WhatsApp, a file icon on the accent for a form.
  - The Asistente column is coloured text (Requiere asesor in orange, Pausado muted), not a pill. Notices are neutral cards with a tinted icon and one action.
- **Sign-in pages.** These follow Revolut's SSO page. There is no card, a narrow left-aligned form sits in the middle of the page, and the fields and button are 48px. The wordmark is at the top left, and the theme button with "Panel del asistente de WhatsApp" is at the bottom left. In light mode the page is white.
- **Type.** Inter for text. Geist (a free stand-in for Revolut's Aeonik Pro) for page titles, card titles, dialog titles, and large figures (for example Conocimiento's usage), at weight 500 for display sizes.
- **Phones.** Below `lg` the layouts are as before the restyle (stacked rows, Conversación / Lead tabs). Only the account menu moved to the header avatar.

Per-company branding is not in v1.

## Hosting, environments, and operations

- **Region.** Supabase (Postgres and Auth) and the backend host are in us-east-1 (N. Virginia). Change this only if Altamira's contract requires LatAm hosting. Do not create the Supabase project in another region.
- **Backoffice.** Vercel.
- **Backend.** A Docker image of the Express app, running as one always-on container (Fly.io, Railway, Render, or similar). Supabase Edge Functions are not the app runtime. Supabase stays Postgres and Auth. The host account is still open. The image is the artifact.
- **Single instance.** The sweeper runs inside the container. Keep one instance until work moves to a proper queue. The thread lease covers the short overlap during a deploy.
- **Setup scripts** (`backend/scripts`). `company:secret` is a debug write of one encrypted company secret (operators set secrets in Configuración → Integraciones). `chat` talks to the assistant from the terminal. `webhook:send` posts a signed test webhook. `db:seed` and `operator:add` are local fixtures only (demo company, sample file, demo threads, an extra operator). A production setup does not run them. The first company and its operators are created from Empresas, which also invites them.
- **Environments.** Staging and production, each with its own database, and a test WhatsApp number in staging. Prompt changes go to staging first.
- **Platform secrets.** Env only, never committed: database URLs (pooled and direct), Supabase URL and keys, the secrets encryption key, and `PLATFORM_ADMIN_EMAILS`. A Google service account is later, with Drive / Sheets, not v1.
- **Monitoring.** Structured logs, error alerts (Sentry or similar), and `LlmUsage` for cost per company.
- **Testing.** A set of real conversations (from Altamira's WhatsApp Web access) is replayed against the prompt after each change. This complements live tuning. It does not replace it.

## Privacy

- Conversations contain personal data. Follow Uruguay's data protection law (Ley 18.331).
- Do not log company secrets, message bodies, or phone numbers in plain text. The secrets API never returns a full secret. The support-access audit stores method and path, never request bodies.
- Support deleting a lead's thread and messages on request.
- Outbound templates only go to leads who gave their phone in a form or wrote first.
- Kapso is one more processor of message content (US hosting, support from Chile). Keep its message retention at 30 days on a paid plan and disclose it under Ley 18.331.

## Out of scope (v1)

Instagram DM, Messenger, email-to-WhatsApp, landing-form automation beyond the one welcome template, mass email / remarketing, Costa Rica ("Erika"), Calendly, native HubSpot AI, voice-note transcription, sending the project PDF presentation, model-written follow-ups outside the 24-hour window (only the one optional approved template), CRMs other than HubSpot, and anything billed as a future version.

Also not in v1: resale features (self-signup, billing, a customer admin for their own company, onboarding). Creating another company is a platform-admin screen, not those features. The architecture is ready for more companies.

Google Drive / Sheets sync and a Connect Google OAuth flow are later, not v1. MCP is not the plan.

## Build order

1. Repo skeleton: `backend/` and `backoffice/`, Prisma schema with `Company`, Supabase Auth, staging deploy.
2. Altamira `Company` row and config. Knowledge file upload (extract text, store per company). Conocimiento page to upload, list, replace, and delete.
3. WhatsApp webhook (Kapso): resolve company, store messages, answer fast, per-thread processing, greeting.
4. Engine with structured output: items to collect, answers from the knowledge block, the forbidden-topic flag, fallback.
5. Handoff and close, with the HubSpot upsert and transcript.
6. Backoffice thread list, detail, pause / resume.
7. Form-lead trigger and welcome template.
8. Optional allowlisted site notes into `siteNotes` (secondary; skip if there is no allowlist). Not built in the MVP.
9. Logging, alerts, usage tracking, replay test set.
10. Live prompt tuning after go-live (ongoing; not a setup checkbox).

## Open at kickoff

- HubSpot property names, and how advisors are notified (owner, task, or both). The property name is set in Configuración → Integraciones → HubSpot.
- Business-hours text, and the approved welcome template's name and wording. Both are set in Configuración once Altamira confirms them.
- HubSpot workflow for the form-lead trigger.
- WhatsApp number connected in Altamira's Kapso project (Altamira's own number, its own Meta Business portfolio, Meta paid by card), Meta business verification, welcome template approval.
- Allowlist of public URLs for site notes.
- Hosting account for the backend.
- Software ownership with Altamira was settled in Nov 2026. Luis owns LeadScope and Altamira is a licensed client.
- Partnership terms with José Daniel and Luis's father, if the product is sold together.
