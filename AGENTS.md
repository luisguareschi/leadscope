# Altamira Uruguay WhatsApp assistant (v1)

WhatsApp assistant for Altamira, a real-estate developer in Uruguay (not Altamira Group Paraguay). Version 1 qualifies leads and hands them to a human advisor. It does not replace the sales team, does not book site visits, and does not quote future rental yields.

## People and status

**Owner.** Luis Guareschi (freelancer, USD 120/h). WhatsApp: +34 695 40 3932. LinkedIn: https://www.linkedin.com/in/luis-guareschi-29a68b1a0/

**Client side.** Fabio Tombion runs Uruguay operations. José Daniel Guzmán consults on HubSpot and marketing every two weeks. Luis's father was on the 30 Sep 2026 call. Victoria (Vicky) is Altamira's only advisor for now. She sends the project documents and is the main panel user. Fabio gives the HubSpot access code when Luis connects it.

**Status (Nov 2026).** Altamira is going live in production in late November or early December 2026. Software ownership is settled. Luis owns LeadScope and Altamira is a licensed client. Onboarding for the second client, Paso Real Logistics, is starting. Implementation lives in this repo (`https://github.com/luisguareschi/leadscope`).

- v1 knowledge is operator uploads. Google Drive / Sheets comes later.
- `README.md` explains how to run the apps locally and has the go-live checklist.
- On 20 Oct 2026 Luis demoed the sandbox to Fabio (`docs/resources/reunion-2026-10-20.md`). They agreed that every lead goes to HubSpot from its first message, and that a lead who wants to talk to a person now skips the questions. Both are built. They also agreed on an email alert to all active operators when a lead wants a call now. That alert is not built yet.
- On 22 Oct 2026 Luis asked for operators to change a thread's Etapa by hand, like a ticket's status in Linear. That is built: a stage picker replaced Marcar contactado.
- The same day he asked for operators to write to the lead from the thread view, so advisors do not need their own phones. That is built: a composer sends from the company's bot number.
- In Nov 2026 Conocimiento gained folders (nested, renamed, moved by drag and drop or Mover a…), and the prompt heads each file with its folder path. That is built.
- In Nov 2026 the panel copy moved from Uruguayan voseo to neutral Spanish with tú forms (tienes, sube, elige). New panel text follows that. What the bot says to leads is company config and keeps each company's own tone.
- In Nov 2026 Luis asked for each integration to be set up in one place, with a test, and for HubSpot to be used only when the client has it. That is built: Configuración has an Integraciones group (WhatsApp (Kapso), Formularios, HubSpot, Anthropic), each with its own Probar conexión, and HubSpot has a per-company switch. Altamira stays on.
- On 9 Nov 2026 Luis asked for a Métricas page: lead and advisor metrics per company and an estimate of what the client spends on Anthropic and WhatsApp. Every operator sees their own company; a platform admin also sees every company side by side. It is free for clients (not quoted). That is built (spec: `docs/specs/metricas.md`). Render and Supabase costs are not tracked yet.
- The same day he asked for Instrucciones to be edited as raw Markdown or seen with the Markdown applied. That is built: Editar / Vista previa toggle, a small format toolbar, and the choice remembered per browser.
- On 17 Nov 2026 he asked for a way to chat with the assistant inside the panel, with no WhatsApp number, to test the prompt and settings before a number is linked. That is built: Probar asistente, its own sidebar page, runs the saved settings through the same prompt and turn logic as WhatsApp, keeps the test chat in the browser, and stores no thread or message: only the Anthropic usage, plus the usual audit entry when a platform admin tests through support access.
- On 23 Nov 2026 he asked for a company-wide switch to pause automated assistant replies during errors or prompt maintenance. That is built: `Company.assistantPaused` (with `assistantPausedAt` and `assistantPausedByEmail`) stops WhatsApp replies and form-lead welcome templates across the company while still storing inbound messages, syncing HubSpot, allowing manual replies, and keeping Probar asistente working. Pausing marks pending inbound messages handled and preserves per-thread pause/needsHuman states; resuming answers from each lead's next message with no backfill. Controlled from Configuración → General and Empresas (for platform admins), with a red "Asistente pausado" pill in the top header while paused to resume from any page.
- On 25 Nov 2026 Luis implemented a 10-ticket product upgrade (`LUI-11`, `LUI-15`, `LUI-16`, `LUI-17`, `LUI-18`, `LUI-19`, `LUI-20`, `LUI-21`, `LUI-32`, `LUI-33`):
  - **Pipeline stages (`LUI-15`, `LUI-16`, `LUI-17`, `LUI-18`):** `Thread.stage` moved from a fixed Postgres enum to a company-configured string with 6 read-only system base stages (`qualifying`, `to_contact`, `contacted`, `not_interested`, `disqualified`, `no_response`), plus up to 10 customizable company stages (editable name, color, and order; treated as sales-owned). Separated `disqualified` (`Descalificado`) from `not_interested` (`Sin interés`). Added configurable inactivity transition from `qualifying` to `no_response` (`inactivity.noResponseHours`), which reactivates if the lead writes back. Fixed stage/state consistency so `to_contact`, `contacted`, and custom sales stages never flip to `state: "closed"` or show `"Cerrado, sin interés"` in HubSpot if the lead says they are not interested later.
  - **Inbound audio & image understanding (`LUI-19`):** Inbound WhatsApp voice notes use Kapso's built-in transcription (`message.kapso.transcript`, no extra service) and inbound images are downloaded to storage and sent via Anthropic's native Vision image blocks. Audio without a transcript or unsupported media still receives `messages.nonText`. On 7 Dec 2026 two fixes followed: inbound images that Kapso serves through a 302 redirect (ActiveStorage to R2) now download, with every hop checked against the media allowlist and `X-API-Key` sent only to Kapso's API origin; and a message WhatsApp reports as unavailable (Meta error 131060) is stored as `unavailable`, gets the fixed message `messages.unavailable` (Mensajes fijos → Mensaje no recibido) asking the lead to resend, and shows as "Mensaje no disponible" in the panel instead of an empty bubble.
  - **24h automatic follow-ups (`LUI-20`):** Optional per-company bot-generated contextual follow-ups within WhatsApp's 24-hour reply window (`followUp.enabled`, `delayHours`, `maxCount`), run by the sweeper and reset whenever the lead replies. Outside the 24-hour window remains out of scope (no Meta template follow-ups).
  - **Media sending & Supabase Storage (`LUI-21`):** Binary files are stored in Supabase Storage (`SUPABASE_STORAGE_BUCKET`, in-memory fake in dev/test). Conocimiento now accepts images (`jpg`, `png`, `webp`) and separates **`internal`** (knowledge-only, never sent to leads) from **`public`** (sendable to leads via bot `sendFileIds` or the panel composer). The panel composer supports attaching uploaded files or picking public Conocimiento files.
  - **Industry-agnostic platform rules (`LUI-11`):** Removed hardcoded real-estate wording from `buildPlatformRules` (`prompt.ts`); Altamira-specific real-estate guidance lives in Altamira's `instructions`.
  - **Draft testing & Basic vs Advanced settings (`LUI-32`, `LUI-33`):** `Probar asistente` accepts an unsaved `draft` (`companyName`, `config`, `instructions`) launched from `Probar borrador` in Configuración / Instrucciones without affecting production. Configuración hides technical item/stage keys behind a toggle and groups technical sections (`Respuestas y límites`, `Reglas y prompt`) under a collapsible `Avanzado` nav group.
  - **Split WhatsApp replies & Conocimiento file preview:** `submit_turn` returns `replies` (1 to 3 short bubbles, capped at 4 and bounded by `maxReplyChars`) so the assistant texts like a person instead of sending walls of text; `process-thread` sends each bubble sequentially with a brief typing pause and a mid-burst pause check, and `Probar asistente` renders each bubble separately. Conocimiento previews uploaded images (`jpg`, `png`, `webp`) and PDFs inline inside `FilePreviewDialog` (with `Vista previa` / `Texto extraído` tabs for PDFs that have text, plus open-in-new-tab and download actions) instead of forcing downloads.
- On 26 Nov 2026 Luis asked for one login to belong to several companies and switch between them in the panel, without breaking single-company operators or support access. That is built: `Operator` email and Supabase user are unique per company (migration `20261126120000_multi_company_operators`, indexes only), `/internal/me` returns `companies`, and `X-Company-Id` also carries an operator's pick. An operator of more than one company gets a company switcher (sidebar row on desktop; tappable subtitle under the page title opening a bottom sheet on a phone). Single-company operators see no change.
- Later on 26 Nov 2026 we shipped four backoffice/engine polish fixes:
  - **Operator invite status:** listing operators reads `confirmed` and `lastSignInAt` from Supabase Auth (`GET /admin/users/:id`) so accepted operators show `Activo` (with last sign-in) instead of staying stuck on `Invitación enviada`, and their menu offers `Enviar enlace de contraseña`.
  - **Bullet summary normalization:** `submit_turn.summary` moved from a single string to a string array (backward-compatible with strings), and `normalizeSummary` / `parseSummaryBullets` clean double-escaped `\n` literals and stray trailing quotes in the engine, HubSpot sync, Conversaciones, and Probar asistente.
  - **Chat & Probar asistente media preview:** clicking PDFs or images in a conversation bubble opens `MediaPreviewDialog` inline (matching Conocimiento's viewer, with iOS PDF fallback, open-in-new-tab, and download); `Probar asistente` `Enviaría:` file chips also open the preview dialog.
  - **Unified super-admin company switcher:** platform admins use the same company switcher across their own companies and all other active companies (labeled `Acceso de soporte` while in support access, with `Empresas` always visible in the nav), replacing the old sidebar footer `SupportBar` and mobile `← Empresas` pill.
- On 27 Nov 2026 we added full WhatsApp Business-Scoped User ID (BSUID) and username support after a real Altamira lead arrived with `business_scoped_user_id` + `username` and no phone number (`migration 20261127120000_whatsapp_bsuid`): `Thread.phone` and `Thread.waId` are nullable, `Thread.bsuid` (unique per company) and `Thread.username` are stored, inbound lookup matches BSUID first then phone (reconciling both when available), outbound Kapso sends use `recipient` instead of `to` when `waId` is absent, HubSpot creates and updates phone-less contacts using `@username`/name, and the panel displays and searches by `@username`/BSUID.
- Later on 27 Nov 2026 `/` became a public landing page in neutral Spanish for prospective clients, in place of the redirect to Conversaciones. Its demo buttons open a WhatsApp chat with Luis, and it shows no prices. The installed PWA now starts at `/threads`.
- On 7 Dec 2026 we added manual Kapso history sync: Configuración → Integraciones → WhatsApp (Kapso) → Sincronizar historial (`POST /internal/whatsapp/sync-history`) imports the number's conversations of the last 14 days from Kapso's List messages API (newest first; the API has no date filter, so older messages are left out and paging stops after a page with nothing newer, since chats Kapso copied in at connection time keep their old dates). It pauses half a second between pages, waits out Kapso's 429 rate limit (its `Retry-After`, else 5, 10, 20, then 30 s, at most 2 minutes of waiting per run) before asking for the same page again, and if Kapso still refuses it imports what it read and warns in the panel. New threads start paused (Contactado if someone answered, else Calificando), imported inbound messages count as handled, and nothing is answered, followed up, moved to Sin respuesta, or written to HubSpot. Existing threads only gain the missing messages. Messages from the last 10 minutes are left to the live webhook, so a lead writing during a sync still gets a reply. `Message.imported` (migration `20261207120000_message_imported_flag`) keeps those messages out of the WhatsApp spend estimate and labels outbound ones as written outside the panel. Re-running it is safe.
- Also on 27 Nov 2026 the Instrucciones editor moved from raw Markdown + read-only Vista previa to a Linear-style Tiptap v3 WYSIWYG editor (`Editor` | `Markdown` toggle, defaulting to `Editor` and remembered per browser). It stays backed by Markdown on `Company.instructions` (`@tiptap/markdown`), supports live Markdown shortcuts, `/` slash commands for blocks, a floating selection bubble menu (including inline links), smart Markdown paste, and a top formatting toolbar, while keeping raw Markdown mode intact.
- On 7 Dec 2026 messages the team writes from the WhatsApp Business App on a Coexistence number became part of the thread (migration `20261207173000_whatsapp_business_app_echoes`). Kapso reports them as `whatsapp.message.sent` with origin `business_app` (sometimes also as an outbound `received`). LeadScope stores each once as an outbound message with `Message.sentFromWhatsappApp`, pauses the bot on that thread like a panel reply (clears `needsHuman`, marks waiting lead messages handled, keeps stage and assignee), and opens a paused thread when the company writes first. The bubble says "Enviado desde WhatsApp Business", HubSpot labels the line `Asesor (WhatsApp Business)`, the prompt gives it the advisor label, and Métricas counts the thread as handled by a person and leaves those messages out of the WhatsApp service-message estimate. A thread the company opens from the app is not counted as a lead in Métricas until the person writes back, and an echo that reveals a BSUID-only lead's phone queues a HubSpot update. Sincronizar historial marks imported outbound messages with origin `business_app` the same way.
- On 7 Dec 2026 Luis asked what basic features HubSpot and respond.io have that LeadScope lacks. Two were built: internal notes on a thread and editing the lead's details by hand. Notes are a Notas internas section in the Lead panel (under Resumen), and the conversation shows only a small marker where each was written that jumps to it; the composer still only writes to the lead. Notes live in their own `ThreadNote` table (migration `20261207200000_thread_notes`) and never reach the lead, the model, follow-ups, Métricas, or HubSpot. They work after the 24-hour window, do not pause the bot, and only their author (or a platform admin through support access) edits or deletes them. The Lead panel's Contacto and Datos del lead have Editar for the name, email, preferred contact, and collected items (`PATCH /internal/threads/:id`), without touching the stage or the bot. With HubSpot on, the long-text property is rewritten; the contact's own name and email are only filled when empty. A bot turn running during an edit keeps the person's values. The WhatsApp profile name now only fills an empty name, so an edited name stays. Search also matches email. Follow-ups were filed in Linear: alerts (`LUI-48`), snooze (`LUI-49`), CSV export (`LUI-50`), and unread state / collision awareness (`LUI-47`).

**Product goal.** Luis owns LeadScope and licenses it to clients. Altamira (Uruguay, real estate) is the first client, and Paso Real Logistics is the second. The system is an industry-agnostic, multi-company product with one shared deployment, every row scoped by company, and company-specific behavior in config and instructions. There are no self-serve resale features yet (signup, billing, or a customer admin for their own company).

A platform admin is allowlisted by `PLATFORM_ADMIN_EMAILS`. That admin can open Empresas and create a company and its first operator, even when the database has no companies and they have no operator row. That is how the first company is created. From Empresas the same admin archives companies (reversible), restores them, and deletes them (permanent, after typing the slug). The admin also adds, invites, archives, and deletes their operators. Company operators cannot see or call that screen. The admin can click Entrar on a company to work inside its panel without an operator row there (support access). Every write made that way is recorded. `db:seed` and `operator:add` are local fixtures only, and a production setup does not run them.

**Paraguay (closed).** Altamira Group (Florencia Ozuna) went with another provider, and their files were removed from this repo. Do not bring back that scope, projects, Calendly links, HubSpot statuses, or GHL notes as the current build.

## What we are building (v1)

Altamira reported about 15 to 20 leads a day and about 60 conversations a day. About 70% of leads write outside office hours.

### 1. WhatsApp assistant

The bot runs on the official API number (marketing/cloud number), reached through Kapso, a Business Solution Provider for the official WhatsApp Cloud API. This was decided in Oct 2026 and Altamira agreed. The due diligence is in the Project store, `docs/whatsapp-options.md`. The conditions are:

- Altamira's own number, never a Kapso-provided one.
- The WhatsApp Business Account sits in Altamira's own Meta Business portfolio.
- Altamira pays Meta by card directly, not with Kapso credits.
- Kapso keeps messages for 30 days, on a paid plan.

The bot greets the lead, then finds out the information each company configures. For Altamira that is interest, budget, and whether they know the projects, all required. It asks naturally, in any order, and never re-asks what the lead already said. It answers the usual questions: price-from, typology, delivery date, orientation. A lead who writes gets the greeting. A lead who arrives from a form gets one welcome. A lead with no interest is written to the CRM and gets no advisor. The bot gives no answers on future rental yield or "guaranteed rent". There is no project-presentation file in v1.

### 2. Knowledge

Operators upload files in the backoffice, per company. Accepted formats are PDF, Word (DOCX, DOC), Excel (XLSX, XLS), OpenDocument (ODT, ODS), PowerPoint (PPTX), CSV, plain text, Markdown, HTML, JSON, and images (JPG, PNG, WebP). The backend extracts text from documents on upload, stores extracted text in Postgres, and stores original binaries in Supabase Storage (`SUPABASE_STORAGE_BUCKET`, in-memory fake in dev/test). Commercial facts (price-from, typology, delivery, orientation) come from those files.

- Each file has a strict visibility: **`internal`** (default for documents; knowledge-only for the prompt, never sent to leads) or **`public`** (required for images; sendable to leads by the assistant via `<sendable_files>` / `sendFileIds` or by operators from the thread composer). Operators can toggle visibility on documents and add a short optional description (up to 300 characters) to any file, internal or public, from the file's menu (Editar descripción). The prompt puts it on the file's `<document>` tag in `<knowledge>`, and on `<file>` in `<sendable_files>` for public files, so operators can say what a file is and when it wins (for example "Lista oficial de precios; manda sobre el brochure").

- Uploading a file with the same name (any case) to the same folder replaces the previous version. The same name in another folder is a separate file. If operators do not re-upload, prices go stale.
- Folders nest to any depth (for example Proyectos / Tres Cruces). Operators create, rename, and delete folders. Deleting a folder that has anything in it asks first, says how many files it holds, and deletes them too.
- Operators rename files (the extension stays) and move files and folders between folders and back to the root. They do it by drag and drop, or with Mover a… for touch and keyboard. A folder never moves into itself or into one of its subfolders. Files dropped from the computer onto a folder upload into it.
- Folders have no descriptions. Files that existed before folders were migrated to the root.
- When documents disagree, the platform rules say specific price, inventory, or availability lists win over general brochures or overviews even when the brochure is newer; between documents of the same kind, the most recently updated wins, and file descriptions are followed. Internal files are never attached or named to leads, but their facts and prices are used to answer (LUI-38, Dec 2026).
- In the prompt, files are grouped by folder: depth-first, a folder's files before its subfolders, sorted by name. Each file is headed by its path ("Proyectos / Tres Cruces / Precios.xlsx"), so the model knows which project it is about.
- Default limits in company config are 60,000 characters of text per file, 150,000 per company, and 15 MB per upload.
- Operators can preview uploaded images (`jpg`, `png`, `webp`) and PDFs inline inside Conocimiento (with a `Vista previa` / `Texto extraído` switch on PDFs that have text, plus open-in-new-tab and download), and preview extracted text on all text-bearing documents.

Allowlisted public site pages (address, amenities) are optional and secondary, and not built in the MVP. Uploaded files win over site notes on commercial facts. There is no RAG, no embeddings, and no live browsing during a chat. The bot does not dump full inventory or unit-level availability in chat. Google Drive / Sheets sync and a Connect Google OAuth flow come later. MCP is not the plan.

### 3. HubSpot Sales Pro

Altamira has had HubSpot live for about 2 months. Fabio wants every lead in the database, even the ones disqualified later.

- HubSpot is optional per company: a switch in Configuración → Integraciones → HubSpot. Off, LeadScope creates and updates nothing, queues no write, retries nothing (turning it off drops pending writes), and the panel hides the HubSpot status and link. Turning it on writes nothing by itself: each lead HubSpot never had is created on their next message, with no backfill. New companies start off. Companies from before the switch were set on start from whether they had a HubSpot token, so Altamira stays on.
- The bullets below apply while it is on.
- The backend creates the HubSpot contact on the lead's first inbound message, or when a form lead arrives. It searches by phone first so nobody is duplicated. The contact gets the WhatsApp profile name and the phone; the bot does not ask for email. The contact id is stored on the thread.
- After each bot turn that changed something (collected fields, summary, stage, call time), and on handoff, close, or when the bot stops itself, the backend updates the same contact. It writes one long text property through the HubSpot API: the assistant's bullet summary and the collected fields at the top, then the transcript. There are no per-field properties.
- Writes run in the background, so the reply to the lead never waits on HubSpot. Failed writes retry with backoff and show in the panel.
- The thread's Lead panel has Abrir en HubSpot once the thread has a contact id. The link is `https://<uiDomain>/contacts/<portalId>/record/0-1/<contactId>`, with the portal id and UI host (for example `app-eu1.hubspot.com`) read from HubSpot's account info API (`GET /account-info/v3/details`) when the token is saved or tested, and stored on the company.
- LeadScope does not create the long-text property. The company creates it by hand (Contact, Multi-line text), and the private app needs `crm.objects.contacts.read` and `crm.objects.contacts.write` only.
- LeadScope never changes the HubSpot lead status. Vicky disqualifies by hand (automating that is v2).
- Do not use HubSpot's native AI. José estimated that route at about USD 1,800 a month at this volume.

### 4. Handoff

If the lead qualifies, the bot asks when an advisor can call, then leaves the case to the team. Advisors keep their own WhatsApp numbers, and the bot does not live on those phones.

**Writing from the panel.** An advisor may also write to the lead from the thread view, through the company's bot number (the existing Kapso send).

- Text with WhatsApp's own *bold*, _italic_, and ~strikethrough~, plus optional file/media attachments (direct upload or picking a `public` file from Conocimiento; `internal` files are blocked with 400 `file_not_public`). The toolbar has buttons for each, and the shortcuts are Ctrl/Cmd+B, Ctrl/Cmd+I, and Ctrl/Cmd+Shift+X. Enter sends and Shift+Enter adds a line. On a touch screen Enter adds a line and the send button sends.
- Only within 24 hours of the lead's last message. The composer shows the time left. Once the window closes it is disabled with an explanation in Spanish, and the API refuses with 409 `reply_window_closed`. The panel sends no templates in v1.
- Sending pauses the assistant on that thread (a "requiere asesor" thread becomes "pausado"). The bot comes back only with Reanudar asistente. A thread nobody had is assigned to the sender; an existing assignee is kept. The stage never changes.
- Each message records who sent it, shown as `Enviado por <name>` on the bubble. Through support access it records the admin's email, audited like any write. Archived operators cannot send.
- If WhatsApp refuses a send, the message is stored as failed with the reason, and the takeover still applies.
- HubSpot labels those lines with the advisor's name. Sending alone does not queue a HubSpot write; the usual rules decide when one happens.
- When the bot resumes, the prompt marks the advisor's messages as written by a person, so the model does not contradict them or re-ask what was settled. A turn that was answering when the advisor wrote drops its reply.

**Stage and bot activity.** A thread tracks two separate things. The lead stage is configurable per company on top of 6 read-only system base stages: Calificando (`qualifying`), Por contactar (`to_contact`), Contactado (`contacted`), Sin interés (`not_interested`), Descalificado (`disqualified`), and Sin respuesta (`no_response`), plus up to 10 customizable company stages (editable name, color, and order; treated as sales-owned). The bot only moves stages forward; a person can set any configured stage in any direction. The bot activity is respondiendo, pausado, or requiere asesor, which map to the existing pause and `needsHuman`.

- The thread reaches Por contactar once every required item ("Necesario para Por contactar" in the panel) is stored and either the lead gives a preferred contact time/channel or the model confirms the lead fits and is ready (`intent: "qualified"`). Leaving `collected` values `null` until confirmed and unambiguous prevents premature handoffs while fit or details are still being clarified.
- It also reaches Por contactar right away when the lead wants to talk to a person now ("llámenme", "quiero hablar con alguien"). That sets the `callNow` flag, stores the call time as "Lo antes posible", and stops the questions. Otherwise it is a normal Por contactar thread, with no badge and no special order.
- The thread stays in Por contactar until a person changes the stage. Nothing the lead writes moves it back.
- After the handoff, and after Contactado, the bot keeps answering questions without re-qualifying. It may remind the lead that an advisor will call.

**Pickers.** Advisors are the company's operators.

- One assignee picker (Linear-style, searchable) assigns, reassigns, or unassigns a thread. It lists Asignarme first, then the company's active operators, then Sin asignar. It appears inline in the Conversaciones row and in the thread view. An archived operator cannot be assigned.
- The stage picker has the same style: the current stage with its colour dot, and a searchable list of Calificando, Por contactar, Contactado, and Sin interés. It appears inline in the Conversaciones Etapa column and in the thread's Seguimiento. It asks for no confirmation, since every move can be undone.
- Choosing Contactado records who and when, and assigns the thread to the current operator if nobody had it. Leaving Contactado clears that record.
- A platform admin in support access has no operator row there, so the picker does not offer Asignarme. The admin can still pick an operator and change the stage. Both are recorded with their email and audited like any other write.

**After a manual stage change.** The bot follows the new stage:

- Calificando: the bot asks for the required items still missing (or finishes clarifying fit if all required items are already stored). Once every required item is stored and the model returns `qualified` (or a call time is recorded), it moves the thread back to Por contactar, at the end of the queue.
- Por contactar: the bot asks only for a call time, if there is none.
- Contactado: the bot answers and asks for nothing.
- Sin interés set by a person: the bot answers without qualifying. The thread comes back only if the lead re-qualifies (every required item stored plus `qualified` or a new call time), or asks for a person (`callNow`).

A turn that was running when a person changed the stage keeps its reply, collected values, and summary, but not its stage or conversation step. Every manual change rewrites the HubSpot property, whose Etapa line says who picked the stage and when. It is logged in `LeadStageChange` (from, to, who, when, support access). Seguimiento shows the thread's last stage change as "Cambio de etapa", or "el asistente" when the bot moved it.

### 5. Small panel

The panel has a thread list, a way to pause the assistant when a person takes over, and a composer to write to the lead from the thread view. The sidebar has Conversaciones, Métricas, Conocimiento, Probar asistente, and Configuración, plus Empresas for a platform admin (who also gets Métricas outside a company).

**Landing.** `/` is a public page for prospective clients, in neutral Spanish with tú forms. A morphing header starts transparent over a full-bleed cobalt atmospheric hero and settles into a centered floating pill on scroll, linking to `/login` (Entrar) or `/threads` (Ir al panel) once signed in. The hero frames a miniature LeadScope panel window that defaults to a Conversaciones lead table and switches into three industry thread views (Inmobiliaria, Logística, Servicios B2B). Below it sit a 3-row alternating 50/50 editorial and frosted-glass checkerboard (Agente IA, Conocimiento, Control y confianza), a 3-column operational highlights strip (24/7, HubSpot opcional, 1 panel), and Preguntas frecuentes with a dark closing banner and founder footer. Every demo button opens a WhatsApp chat with Luis (`WHATSAPP_DEMO_URL` in `backoffice/components/landing/landing-data.ts`). It shows no prices and follows the panel's light and dark themes. An installed PWA that opens `/` goes straight to `/threads`.

**Conversaciones.**

- Separate columns for the lead stage (Etapa) and the bot activity (Asistente), and the assignee picker in an Asignado column.
- Filters by lead stage, by bot activity, and by "Asignadas a mí". Por contactar is the advisors' queue: oldest handoff first, with the time waiting and an "Escribió de nuevo" badge when the lead wrote after the handoff.
- The sidebar badge counts Por contactar threads nobody has taken.

**Thread view.** The same split (Etapa, Asistente, Asignado) with both pickers and the last stage change. A composer under the conversation writes to the lead (see Handoff). The Lead panel has Notas internas (team-only notes, newest first; a marker in the conversation jumps to each), and its Contacto and Datos del lead can be edited by hand. Every bubble renders WhatsApp's markup, and outbound bubbles say "Asistente" or `Enviado por <name>`. With HubSpot on, the Lead panel shows its status and Abrir en HubSpot; with it off, neither the thread nor the list shows HubSpot.

**On a phone.** Below `md`, navigation moves to a bottom tab bar with iOS safe-area insets (`viewport-fit=cover`, `env(safe-area-inset-*)`), toasts appear at top-center, Stage/Assignee pickers and Configuración section navigation open as bottom sheets, and wide Métricas tables render as stacked cards. Below `lg`, Conversaciones uses stacked rows and the thread view hides the global header in favor of a compact thread bar, Conversación / Lead tabs, and a compact composer with collapsible formatting controls. From `lg` up the desktop layout is unchanged.

**Métricas.** Read-only, built from existing tables (no new data). Any operator sees their own company; a platform admin picks a company and also gets a comparison table of every company.

- A date range (7, 30, 90 days, this month, last month) in the company's timezone. Leads are counted on the day they first wrote, with their current stage, because the bot's own stage moves are not logged.
- Tiles: new leads (WhatsApp / form), qualified %, Sin interés %, out-of-hours % (fixed rule: weekdays 9 to 18 in the company timezone, since business hours are free text), median and p90 time from Por contactar to Contactado, and leads who asked to talk now.
- Charts: leads per day stacked by stage, and the weekly median time to contact.
- "Ahora mismo", which ignores the range: the Por contactar queue (unassigned, over 24 h, oldest wait), threads where the bot stopped by reason, days since the last knowledge upload, and HubSpot pending/failing writes (only with HubSpot on).
- Messages by kind, and an estimate of the client's own spend: Anthropic at list price per model (`backend/src/features/metrics/pricing.ts`) and WhatsApp at USD 0.085 per template and USD 0.0113 per reply after 1,000 free a month. Kapso is a note only. The client pays all three.

**Conocimiento.** Upload, list, replace, rename, move, and delete files in a folder tree. It keeps the same list look. On a phone the rows keep the name, details, and ⋯ menu. There is no sheet sync. Reglas y prompt shows the files in prompt order with their folder paths.

**Probar asistente.** Its own sidebar page (`/probar`), moved out of Configuración on 18 Nov 2026 at Luis's request. It is a chat where any operator (or a platform admin through support access) plays a lead against the saved settings and files, or against an unsaved draft from Configuración / Instrucciones (`Probar borrador`, stored in browser `sessionStorage`), with no WhatsApp number. Each message calls the model with the same prompt and turn logic as WhatsApp. A side panel shows the stage, the collected items, the call time, the summary, and what the model flagged, and the chat indicates which public files the bot would send. When the real bot would stop, it shows the fixed line, why, and what the model wanted to say. The chat lives in the browser, and a reply on its way still lands if the person opens another page. No thread or message is stored, nothing goes to WhatsApp or HubSpot, and only the Anthropic usage is recorded (the company pays for it), plus the usual `AdminAuditEntry` when a platform admin tests through support access. The chat is kept per signed-in person and company, so the next person on a shared browser does not see it. It does not test form leads, inbound attachments, or the 24-hour window.

**Configuración.** Any operator of the company can edit it. There are no admin/member roles in the MVP. A platform admin can too, through support access.

- The layout is a grouped section nav, one section at a time:
  - Asistente: General, Conversación, Etapas, Seguimiento, Temas prohibidos, Mensajes fijos.
  - Prompt: Instrucciones.
  - Integraciones: WhatsApp (Kapso), Formularios, HubSpot, Anthropic. See Integraciones below.
  - Empresa: Historial, and Operadores for support access.
  - Avanzado (collapsed by default): Respuestas y límites (temperature, history, wait, and knowledge limits) and Reglas y prompt. Technical item/stage keys (`Clave`) are also hidden behind a toggle in Conversación and Etapas.
- One config draft spans the Asistente sections and the config fields that moved to Integraciones (welcome template, HubSpot property, model). A save bar shows only when there are unsaved changes. Those fields are still in the config, so Historial versions and restores them as before.
- General has two separate name fields. "Nombre de la empresa" is `Company.name`, the one value that the prompt, Empresas, and the panel read. "Nombre del asistente" is `config.assistantName` (for example "Almira"), and it is optional. The prompt says "Almira, the virtual assistant of Altamira" and never swaps them. Until 22 Oct 2026 a single `displayName`, labeled as the assistant's name, was used by the prompt as the company's name. The migration split it in two.
- The company config covers tone, the information to collect, forbidden topics, fixed messages, business hours, the welcome template, the HubSpot property name, the model, and knowledge limits. The panel validates it before saving.
  - The information to collect is up to 10 items. Each has a key, a name, a short description for the prompt, and a choice between "Necesario para Por contactar" and optional.
  - Forbidden topics are plain language, with no regex patterns.
  - Idioma, Zona horaria (IANA), País de los teléfonos (country and calling code), and the model (in Integraciones → Anthropic) are searchable selects. The model list comes from Anthropic's API when the company has its key, and from a fixed list otherwise. A saved value outside the list stays valid.
- The WhatsApp phone number id is a unique column on the company that routes inbound webhooks. It is empty until the company has a number.
- The company instructions are free text, written in Markdown. Instrucciones has Editar (raw Markdown, toolbar for bold, italic, H1 to H3 headings, and lists, with Ctrl/Cmd+B and Ctrl/Cmd+I) and Vista previa (the unsaved draft rendered, no raw HTML). The prompt receives the raw text unchanged.
- The platform rules the engine depends on stay in code and are shown read-only, next to the full prompt the model would receive. They cover the submit_turn output format, the required-items handoff, the needsHuman and forbidden-topic flags, and the 24-hour window.
- Each save of the config, the instructions, the company's name, or the phone number id keeps a version with who and when. Any version can be restored.

**Integraciones.** A group of Configuración with one section per provider, each with what it needs, a Spanish guide, and a Probar conexión that checks something real without sending a message to anyone. Results are in Spanish, one line per check, with the reason for each failure. The old `/integrations` route and `?tab=integrations` open WhatsApp (Kapso); `?tab=crm` opens Formularios and `?tab=model` Respuestas y límites.

- **WhatsApp (Kapso).** The Phone number ID, the Kapso API key, the company's exact webhook URL with a copy button, the webhook secret, and the guide. Probar conexión asks Kapso for the number's health and for the webhook that points at the company. Sincronizar historial imports the last 14 days of conversations from Kapso (read-only on Kapso, no media downloaded, at most 200 pages of 100 per run, paced and retried on Kapso's rate limit); new chats start paused and nothing goes to HubSpot.
- **Formularios.** The form-lead hook URL with a copy button, the form-lead secret, a guide for the HubSpot "Send a webhook" workflow, and the welcome template (moved from the old Bienvenida y CRM). Probar conexión checks the secret is set and that the welcome template exists, in that language and approved, in the number's WhatsApp account (Kapso's Get phone number for the account id, then List message templates).
- **HubSpot.** The on/off switch, the access token, the long-text property name (moved from Bienvenida y CRM), the account it belongs to, and a guide (private app, the two contact scopes, creating the property by hand, where to paste the token). Probar conexión checks the token (account info), its scopes (private-app token info), and that the property exists and is text. It reads only, and saves the account for the record link.
- **Anthropic.** The API key and the model (moved from Modelo y límites). Probar conexión retrieves the saved model from Anthropic's Models API with the key (no message is generated), so a wrong key and a model the key cannot use read differently.
- Secrets are write-only. The panel shows whether each one is set, and the last 4 characters when that does not reveal the whole value. It never shows the full secret. An empty field does not clear a secret; Quitar does.
- `SECRETS_ENCRYPTION_KEY` stays a server env var. `npm run company:secret` remains for debugging.

**Empresas.** A platform-admin page. The signed-in Supabase email must be on `PLATFORM_ADMIN_EMAILS` (comma-separated, not hardcoded). That login can open it with no operator row and no companies. Operators who are not on the list get no nav item and a 403 on the routes.

- It creates a company (row, slug, starter config, first operator email) and lists existing companies. Archived ones sit behind Mostrar archivadas. Empresas does not collect API keys.
- Archiving a company blocks its operators with a 403 and a reason in Spanish, refuses support access into it, makes the WhatsApp webhook ignore its number (nothing stored, no reply), and makes its form-lead hook return 404. Restaurar undoes it.
- Eliminar asks the admin to type the slug back, then removes the company and its data by cascade.

**Operators.** The admin manages a company's operators from Empresas (Operadores), or from inside the company through support access (Configuración → Operadores, admin only).

- Adding an operator saves the row, then creates the Supabase Auth user and sends Supabase's invitation email through the Supabase admin API with `SUPABASE_SERVICE_ROLE_KEY` (server env only). The link points to `/auth/set-password` on the panel that sent the request: its Origin when that matches `BACKOFFICE_ORIGIN`, otherwise the first exact entry. `BACKOFFICE_ORIGIN` is a comma-separated list, and an entry may use one `*` in the first host label for Render PR previews.
- If a Supabase user with that email already exists, it is linked instead. That is how an operator of one company is added to another: one row per company, the same login, no new email if they have a password. The same email twice in one company is refused (409 `email_taken`).
- A failed invite keeps the row with a reason in Spanish, and the admin can resend it. Resending to an account that already has a password sends the password-reset email.
- The first operator of a new company is invited the same way, and may already be an operator elsewhere. After that, operators sign in only to their own companies.
- An operator of several companies switches between them from the company switcher, which shows only with more than one active company and never inside support access. The pick is kept per tab and remembered for new tabs. Without one, the API uses the oldest active membership.
- Archiving an operator blocks that login in that company until it is restored; their other companies stay open. The API refuses it; the Supabase user is not banned.
- Deleting an operator removes the row and its Supabase user, unless that login is still an operator of another company or on `PLATFORM_ADMIN_EMAILS`.
- In `AUTH_MODE=dev` an in-memory stand-in replaces Supabase.
- `db:seed` and `operator:add` stay as local fixtures, and a production setup does not run them.

**Support access.** Each company row has Entrar. The panel then sends `X-Company-Id` on every API request. The same header carries an operator's pick in the company switcher. When the login has an active operator row in that company, it runs as that operator (even a platform admin, not audited). Otherwise the API honors it only when the signed-in email is on `PLATFORM_ADMIN_EMAILS`, as support access. Anyone else gets 403 `company_not_accessible`, never another company. The admin needs no operator row in that company. They see its Conversaciones, Conocimiento, and Integraciones (secrets still write-only), under a bar that says "Viendo como administrador: <empresa>" with Volver a Empresas.

`AdminAuditEntry` records every write made through support access and every Empresas write to an existing company (archive, restore, delete, operator changes). Each entry has the admin email, company id and slug, method and path, status, and time. Entries keep the slug and survive the company's deletion. There is no screen to browse them yet.

## Commercial terms

Quote these only if asked.

- **Altamira (agreed terms, Nov 2026).** Luis owns the software and Altamira is a client using LeadScope. Altamira pays about USD 2,000 to 2,500 for the initial build plus about USD 250 to 300 a month for the license. The original 2 Oct 2026 proposal quoted USD 2,000 setup plus USD 950 a month with a 6-month minimum.
- Altamira is going to production in late November or early December 2026.
- Clients pay their own Anthropic usage, Meta/WhatsApp fees, Kapso plan, and CRM license. For Altamira, José estimated the WhatsApp platform cost at USD 120 to 250 a month, separate from LeadScope's license.
- Meta pricing from 1 Oct 2026 in Uruguay (Meta's "Rest of Latin America"): a marketing template costs about USD 0.085 per send. A service reply inside the 24-hour window costs about USD 0.0113, after 1,000 free service messages per number per month. Utility templates cost the same USD 0.0113. There is also a 72-hour pricing window. That pricing window is separate from the product rule: free-form replies only within 24 hours of the lead's last message, and v1 does not follow up after that.
- Kapso is billed separately. Free (2,000 messages a month, 1 number) is for testing. Pro at USD 25 a month (100,000 messages, 3 numbers) is for production. Altamira pays Kapso (settled 9 Nov 2026), like Anthropic and Meta.
- The proposal is dated 2 Oct 2026 and was valid for 1 week.

## Out of scope (v1)

These are not in the sendable proposal. Internally they are: Instagram DM, Messenger, email-to-WhatsApp, landing-form automation beyond the one welcome, mass email and remarketing, a second country (Costa Rica / "Erika"), native HubSpot AI, Calendly, a full CRM rebuild, follow-ups outside WhatsApp's 24-hour window, resale features (signup, billing, a customer admin for their own company), and Google Drive / Sheets sync (including a Connect Google OAuth flow; MCP is not the plan). Anything new after v1 is a separate quote.

Creating the next company is in the panel for a platform admin. It is not a customer-facing admin. Support access (Entrar) is for that admin, not a company switcher for operators.

## Product rules

- The model is Anthropic `claude-haiku-4-5`, behind one `complete()`. Behavior will need live tuning, because tests alone will not catch bad answers.
- Never answer about future rental yield or guaranteed returns.
- Price-from and typology are allowed. Full availability stays with the advisor.
- Knowledge changes often (units, prices, quotas). Uploaded files are the commercial source, not a prompt frozen at kickoff. Re-uploading with the same name to the same folder replaces the previous file, and prices go stale if operators do not re-upload. Folders give the model context, since each file is headed by its folder path. The character limits are the same with or without folders. Public site notes are optional and for stable facts only. Commercial facts in the uploaded files win over site notes.
- There are two kinds of WhatsApp number: the API number for the bot, and advisors' personal numbers. Advisors may reply from the bot number inside the panel, through the thread view's composer, which pauses the bot. Answering from their personal phones is still fine. The bot never lives on an advisor's phone, and the panel does not connect personal numbers.
- The bot only moves the lead stage forward. It moves Calificando to Por contactar, or to Sin interés. Sin interés comes back to Por contactar only if the lead re-qualifies or asks to talk to a person now. From Por contactar and Contactado only a person moves the stage. A person can set any stage in any direction from the stage picker. The bot then continues forward from there, and a person's change wins over a turn that was running.
- HubSpot, when the company has it on, gets the contact from the first message, and the same content after every turn that changes it. The status line in the property follows the thread (stage, needsHuman, closed). With it off, nothing reaches HubSpot.
- The model returns structured fields through `submit_turn`: `replies` (1 to 3 short WhatsApp bubbles to send sequentially, capped at 4 and bounded by `maxReplyChars`), collected values by item key, the call time, an intent with an explicit not-interested, needsHuman, `callNow` for a lead who wants to talk to a person now, a forbidden-topic flag, and a short bullet summary of the conversation and what the lead wants. The summary is stored on the thread every turn. The engine owns the conversation state.
- Handoff starts only once every required item is stored, or on `callNow`. Optional items never hold it up. On `callNow` the platform rule tells the model to answer that an advisor will contact the lead as soon as possible. A phone number to call right away comes only from the company instructions: there is no setting for it, no business-hours logic, and never a hardcoded number. The thread's Lead panel shows the summary and the collected fields.
- The bot stops itself (`needsHuman`) in three cases: a lead asks something only a person can answer (a complaint, an existing purchase), the model flags a forbidden topic (the lead asked about one, or its reply would touch one), or the model or WhatsApp fails. The engine then sends one fixed line from company config, never the model's own words on a forbidden topic. It writes HubSpot and waits until an operator marks the thread attended. Forbidden topics are plain language only, and there is no regex check on replies.
- Nothing Altamira-specific is hardcoded. Tone, the information to collect, forbidden topics, knowledge sources, and CRM settings live in company config, and the company's own instructions live on the Company row. The system prompt is the platform rules (in code, filled from the config), then the company instructions, then the knowledge block. The platform rules win if they disagree.

## Stack (v1)

One repo holds two apps.

`backend/` is Express 5, Prisma 7, Anthropic, WhatsApp, and HubSpot, deployed as a Docker container. There is one controller and one service per endpoint, and services call Prisma directly.

`backoffice/` is a client-side Next.js 16 app: shadcn on the `dashboard-01` layout, Tailwind 4, and React Query.

- Motion animates lists (the Conocimiento tree and upload rows). Animation is off when the system asks for reduced motion.
- The look follows Revolut Business's admin dashboard and the Revolut web app (Nov 2026). Light mode is a soft grey canvas with white cards. Dark mode is Revolut's near-black canvas with navy-tinted cards. Buttons are ink/white pills, the accent is cobalt/periwinkle, body text is Inter, and headings are Geist.
- The header has the page title and the account avatar menu, which holds the theme choice. The Conversaciones search (⌘K) sits at the top of that page only. The sign-in pages follow Revolut's SSO page.
- Light and dark mode come from theme tokens in `app/globals.css`. The theme follows the system by default, can be switched from the account menu (and the theme button on the sign-in pages), and is remembered per browser.
- The panel installs as a PWA through `app/manifest.ts`, the LeadScope icons, and `public/sw.js`. The manifest's `start_url` is `/threads`, so the installed app opens Conversaciones and not the landing page. The service worker caches only an offline page in Spanish (never panel data) and handles opt-in Web Push notifications (VAPID, configured via `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and optional `VAPID_SUBJECT` on the backend; per-device subscriptions in `PushSubscription` and per-company event preferences on `Operator`, configured from the account menu's Notificaciones dialog and a one-time dismissible banner in Conversaciones).
- Panel copy is neutral Spanish with tú forms, not Uruguayan voseo.

Supabase provides Postgres and Auth. Prisma owns the schema and all database access from the backend. Local development uses Postgres, with Docker Compose standing in for Supabase. Supabase and the app host are in us-east-1.

WhatsApp goes through Kapso, not the Meta Cloud API directly. Each company has its own Kapso project. Its Kapso webhook posts to `/webhooks/kapso/<company slug>`, and the backend verifies it with that company's webhook secret (hex HMAC-SHA256 in `X-Webhook-Signature`). Replies and the welcome template go to Kapso's WhatsApp API (Meta's body, `X-API-Key`). The webhook ignores Kapso's `history_sync` backfills; past conversations come in only through Sincronizar historial, which reads Kapso's Platform API List messages with the same parser. The channel sits behind an adapter so another provider could be added, but Kapso is the one that ships. There is no platform-wide WhatsApp env var.

Per-company Anthropic, Kapso, HubSpot, and form-lead secrets are encrypted on the Company row with AES-256-GCM. An operator sets them for their own company from Configuración → Integraciones (a platform admin can too, through support access). The API never returns the full value. The encryption key stays in the server environment. There is no Vault in v1. Google access comes later, with Drive / Sheets.

One deployment serves all companies. The same image can be deployed separately if a client needs isolation. Knowledge is text extracted from uploaded files, stored in Postgres per company, and injected into the Anthropic prompt (no RAG). Optional allowlisted site pages are secondary. Details are in `docs/design.md`.

## Docs (source of truth)

- `docs/design.md` is how we build v1: stack, knowledge, conversation, data model, build order. Update it when an architecture decision changes. The accepted proposal (`docs/Propuesta-comercial-Almira-IA.html` and its PDFs, with and without prices) still says knowledge comes from a private Google Drive project sheet. That commercial copy is unchanged. The build plan is uploads: in v1, knowledge is files operators upload in the backoffice. Google Drive / Sheets sync comes later.
- `docs/Propuesta-comercial-Almira-IA.html` is the current Uruguay v1 proposal, with prices. Edit it when the proposal changes. Its visual style follows grupoaltamira.uy: Montserrat, teal `#00374d`, gold `#bd995c`, a cream page, and uppercase labels.
- `docs/Propuesta-comercial-Almira-IA.pdf` is the sendable PDF with prices. Regenerate it from the HTML after any proposal change.
- `docs/Propuesta-comercial-Almira-IA-sin-precios.html` is the same proposal with no fees, so Altamira can name a price first. Keep it in sync with the priced HTML except for money and the closing line.
- `docs/Propuesta-comercial-Almira-IA-sin-precios.pdf` is the sendable PDF of that copy.
- `docs/resources/reunion-2026-09-30.md` summarizes the 30 Sep 2026 meeting (Fabio, José Daniel, Luis).
- `docs/resources/reunion-2026-10-20.md` summarizes the 20 Oct 2026 demo (Fabio, Luis): HubSpot from the first message, the "quiere hablar ya" path, and the operator email alert (not built yet).

## How to work in this repo

- Respond to Luis in English. Client-facing documents stay in Spanish.
- The HTML proposal is the commercial contract and `docs/design.md` is the build plan. Implementation has started. Do not go beyond that design.
- Keep this file current. After any change to scope, price, timeline, status, people, channels, product rules, integrations, stack, or other project detail, update `AGENTS.md` in the same turn. If the design is affected, update `docs/design.md`. If the sendable proposal is affected, update the HTML and regenerate the PDF.
