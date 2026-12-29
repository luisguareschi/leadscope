export type ThreadState =
  "greeting" | "qualify" | "answer" | "handoff" | "closed";

export type SystemLeadStage =
  | "qualifying"
  | "to_contact"
  | "contacted"
  | "not_interested"
  | "disqualified"
  | "no_response";

/** Pipeline stage key: one of the 6 system stages or a company-defined custom stage. */
export type LeadStage = string;

export type StageColor =
  | "pending"
  | "warning"
  | "ok"
  | "muted"
  | "error"
  | "info"
  | "purple"
  | "cyan"
  | "amber"
  | "orange"
  | "pink"
  | "lime";

export type StageConfig = {
  key: string;
  label: string;
  color: StageColor;
  system: boolean;
};

export const MAX_CUSTOM_STAGES = 10;

/** What the assistant is doing in the thread, independent of the stage. */
export type BotActivity = "active" | "paused" | "needs_human";
export type StageFilter = string;
export type BotFilter = "all" | BotActivity;
export type AssigneeFilter = "all" | "me" | "none";
export type ThreadFilters = {
  stage: StageFilter;
  bot: BotFilter;
  assignee: AssigneeFilter;
  search: string;
};
export type CrmStatus = "none" | "pending" | "synced" | "failed";

/** An operator of the company who can have threads. */
export type Assignee = { id: string; email: string; me: boolean };

export type Thread = {
  id: string;
  phone: string | null;
  bsuid: string | null;
  username: string | null;
  name: string | null;
  email: string | null;
  source: "whatsapp" | "form";
  state: ThreadState;
  stage: LeadStage;
  botActivity: BotActivity;
  paused: boolean;
  pausedAt: string | null;
  needsHuman: boolean;
  needsHumanReason: string | null;
  /** When it reached Por contactar. */
  handedOffAt: string | null;
  /** The lead wrote after reaching Por contactar, or after being marked Contactado. */
  wroteAgain: boolean;
  assignee: { id: string; email: string; archived: boolean } | null;
  assignedAt: string | null;
  contactedAt: string | null;
  /** Email of whoever marked it contacted. */
  contactedBy: string | null;
  /** The last stage change; `by` is null when the assistant made it. */
  stageChange: { at: string; by: string | null } | null;
  /** What the lead said, by collect item key. */
  collected: Record<string, string>;
  /** Bullets from the assistant, rewritten every turn: the conversation and what the lead wants. */
  summary: string | null;
  callTime: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  /** True when the latest non-imported outbound WhatsApp message failed. */
  lastOutboundFailed: boolean;
  replyWindowClosesAt: string | null;
  /** Null while the company has HubSpot off. */
  crm: {
    status: CrmStatus;
    contactId: string | null;
    /** The contact's record in HubSpot, once the account is known. */
    url: string | null;
    syncedAt: string | null;
    lastError: string | null;
    retriesExhausted: boolean;
  } | null;
  createdAt: string;
};

/** One item to collect with the lead's value. `required` is null for a key no item has anymore. */
export type LeadField = {
  key: string;
  name: string;
  required: boolean | null;
  value: string | null;
};

export type ThreadDetail = {
  thread: Thread;
  fields: LeadField[];
  messages: ChatMessage[];
  notes: ThreadNote[];
};

/** An internal note on a thread: only the company's team sees it, never the lead or the assistant. */
export type ThreadNote = {
  id: string;
  body: string;
  /** `support` when a platform admin wrote it through support access. */
  author: { email: string; support: boolean };
  createdAt: string;
  updatedAt: string;
};

/** A person corrects the lead's contact or collected items. Null clears a value. */
export type UpdateThreadLeadInput = {
  name?: string | null;
  email?: string | null;
  callTime?: string | null;
  collected?: Record<string, string | null>;
};

export type ChatMessage = {
  id: string;
  direction: "inbound" | "outbound";
  type: string;
  body: string;
  media: { mimeType: string; fileName: string | null } | null;
  status: string | null;
  /** Why WhatsApp refused it when it was sent. */
  error: string | null;
  sentAt: string;
  /** Which person wrote it, and where; null for the assistant, automatic templates, and the lead. */
  sentBy:
    | { kind: "panel"; email: string; support: boolean }
    | { kind: "whatsapp_app" }
    | null;
  /** Imported from Kapso history; an outbound one was written outside the panel. */
  imported?: boolean;
};

export type ThreadsPage = { threads: Thread[]; nextCursor: string | null };

export type ThreadsSummary = {
  total: number;
  stages: Record<string, number>;
  bot: Record<BotActivity, number>;
  /** Null for a platform admin in support access, who has no operator row here. */
  mine: { all: number; toContact: number } | null;
  unassignedToContact: number;
};

export type KnowledgeFolder = {
  id: string;
  /** Null at the root. */
  parentId: string | null;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeVisibility = "internal" | "public";

export type KnowledgeFile = {
  id: string;
  /** Null at the root. */
  folderId: string | null;
  name: string;
  format: string;
  formatLabel: string;
  mimeType: string;
  sizeBytes: number;
  charCount: number;
  visibility: KnowledgeVisibility;
  includeInPrompt: boolean;
  hasFile: boolean;
  description: string | null;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeList = {
  folders: KnowledgeFolder[];
  files: KnowledgeFile[];
  usage: {
    usedChars: number;
    maxFileBytes: number;
    maxCharsPerFile: number;
    maxCharsTotal: number;
  };
  acceptedExtensions: string[];
};

export type AssistantStatus = {
  paused: boolean;
  pausedAt: string | null;
  pausedByEmail: string | null;
};

export type Me = {
  operator: { email: string } | null;
  /** The company the panel works in: the operator's pick, or the one a platform admin entered. */
  /** `id` never changes and is never reused; a deleted company's slug can be. */
  company: {
    id: string;
    name: string;
    slug: string;
    assistantPaused: boolean;
    assistantPausedAt: string | null;
    assistantPausedByEmail: string | null;
  } | null;
  /** The login's active operator companies, by name. More than one shows the company switcher. */
  companies: MeCompany[];
  platformAdmin: boolean;
  /** A platform admin entered a company they are not an operator of. */
  supportAccess: boolean;
};

export type MeCompany = {
  id: string;
  name: string;
  slug: string;
  assistantPaused: boolean;
};

export type CompanySummary = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  /** Set while archived: its operators cannot sign in and the bot ignores its number. */
  archivedAt: string | null;
  assistantPaused: boolean;
  assistantPausedAt: string | null;
  assistantPausedByEmail: string | null;
  operators: { id: string; email: string; archived: boolean }[];
};

export type CompaniesList = { companies: CompanySummary[] };

export type CompanyListStatus = "active" | "archived" | "all";

export type Operator = {
  id: string;
  email: string;
  createdAt: string;
  archivedAt: string | null;
  /** Linked to a Supabase user (invited or already existing). */
  hasLogin: boolean;
  /** The Supabase user confirmed their account / accepted the invitation. */
  confirmed: boolean;
  /** Last sign-in reported by Supabase Auth, when available. */
  lastSignInAt: string | null;
  invitedAt: string | null;
  /** Why the last invitation failed. Null once one succeeds. */
  inviteError: string | null;
  /** On PLATFORM_ADMIN_EMAILS: deleting the operator keeps their Supabase user. */
  platformAdmin: boolean;
};

/**
 * `sent`: invitation email. `linked`: the email already had a Supabase account, linked with no
 * email. `reset_sent`: a resend for such an account, which gets the password-reset email.
 */
export type InviteOutcome =
  | { status: "sent" | "linked" | "reset_sent" }
  | { status: "failed"; message: string };

export type OperatorWrite = { operator: Operator; invite: InviteOutcome };

export type AuthUserRemoval =
  | { status: "removed" | "kept_platform_admin" | "kept_operator" | "none" }
  | { status: "failed"; message: string };

export type DeleteCompanyResult = {
  deleted: { id: string; slug: string };
  authUsers: { removed: number; kept: number; failed: string[] };
};

export type SelectOption = { value: string; label: string };

export type SettingsOptions = {
  languages: SelectOption[];
  timezones: SelectOption[];
  countries: Array<SelectOption & { callingCode: string }>;
  models: {
    /** `anthropic`: listed with the company's key. `fallback`: the fixed list. */
    source: "anthropic" | "fallback";
    options: Array<
      SelectOption & { legacy: boolean; supportsTemperature: boolean }
    >;
  };
};

export type CreateCompanyInput = {
  name: string;
  slug: string;
  operatorEmail: string;
};

export type CreateCompanyResult = {
  company: CompanySummary;
  invite: InviteOutcome | null;
};

export type SecretName =
  | "anthropicApiKey"
  | "kapsoApiKey"
  | "kapsoWebhookSecret"
  | "hubspotAccessToken"
  | "formLeadSecret";

/** Write-only status. `last4` is absent when showing it would reveal the whole secret. */
export type SecretStatus = {
  name: SecretName;
  set: boolean;
  last4: string | null;
};

export type SecretsList = { secrets: SecretStatus[] };

/** Something the assistant finds out from the lead. `key` is how it is stored on the thread. */
export type CollectItem = {
  key: string;
  name: string;
  description: string;
  required: boolean;
};

/** Mirrors `MAX_COLLECT_ITEMS` in the backend. */
export const MAX_COLLECT_ITEMS = 10;

export type KapsoPlanTier = "free" | "pro" | "platform" | "custom";

export type KapsoPlan =
  | { tier: "free" }
  | { tier: "pro" }
  | { tier: "platform" }
  | {
      tier: "custom";
      label: string;
      monthlyMessageLimit: number;
      monthlyPriceUsd: number;
      overagePerMessageUsd: number;
    };

export type KapsoUsageStatus = "ok" | "warning" | "critical";

export type KapsoSpendMetrics = {
  tier: KapsoPlanTier;
  label: string;
  monthlyMessageLimit: number;
  monthlyPriceUsd: number;
  overagePerMessageUsd: number;
  currentMonthMessages: number;
  usageRatio: number;
  status: KapsoUsageStatus;
  projectedMonthMessages: number | null;
  overageMessages: number;
  overageUsd: number;
  rangeUsd: number;
};

export type KapsoUsageSummary = {
  tier: KapsoPlanTier;
  label: string;
  currentMonthMessages: number;
  monthlyMessageLimit: number;
  usageRatio: number;
  status: KapsoUsageStatus;
};

/** Mirrors the backend's `CompanyConfig` (companies/company-config.ts). */
export type CompanyConfig = {
  /** The assistant's own name, e.g. "Almira". Empty: it has none. The company's is `companyName`. */
  assistantName: string;
  language: string;
  tone: string;
  timezone: string;
  defaultCountry: string;
  businessHours: string;
  collect: CollectItem[];
  forbiddenTopics: { describe: string[] };
  messages: {
    fallback: string;
    needsHuman: string;
    nonText: string;
    unavailable: string;
  };
  maxReplyChars: number;
  llm: {
    model: string;
    temperature: number;
    historyLimit: number;
    timeoutMs: number;
  };
  knowledge: {
    maxFileBytes: number;
    maxCharsPerFile: number;
    maxCharsTotal: number;
  };
  crm: { provider: "hubspot"; transcriptProperty: string };
  whatsapp: {
    welcomeTemplate: {
      name: string;
      language: string;
      bodyPreview: string;
    } | null;
    kapsoPlan?: KapsoPlan;
  };
  stages: StageConfig[];
  followUp: {
    enabled: boolean;
    delayHours: number;
    maxCount: number;
  };
  /** One approved template once WhatsApp's 24-hour window has closed. Meta bills each send. */
  postWindowFollowUp: {
    enabled: boolean;
    /** Hours since the last message, 25 to 168. */
    delayHours: number;
    /** Local hours in `timezone`: sends from `sendStartHour:00` until before `sendEndHour:00`. */
    sendStartHour: number;
    sendEndHour: number;
    template: PostWindowFollowUpTemplate | null;
  };
  inactivity: {
    noResponseHours: number | null;
  };
};

export type PostWindowFollowUpTemplate = {
  name: string;
  language: string;
  bodyPreview: string;
  /** Fills a 1-variable template when the lead has no name; empty for 0-variable templates. */
  leadNameFallback: string;
};

export type CompanySettings = {
  config: CompanyConfig;
  /** `Company.name`: what the prompt, Empresas, and the panel call the company. */
  companyName: string;
  instructions: string;
  /** Phone number ID of the company's WhatsApp number (Kapso shows Meta's id). Null until it has one. */
  whatsappPhoneNumberId: string | null;
  /** Append to the API's public URL to get the webhook URL to paste in Kapso. */
  kapsoWebhookPath: string;
  /** Append to the API's public URL to get the URL the form workflow posts to. */
  formLeadPath: string;
  hubspot: HubspotSettings;
  assistant: AssistantStatus;
  /** Read-only: written in code and filled in with the config. */
  platformRules: string;
  currentVersions: {
    config: string | null;
    instructions: string | null;
    companyName: string | null;
    whatsappPhoneNumberId: string | null;
  };
  limits: { instructionsMaxChars: number };
};

export type SettingsSaveResult = {
  changed: boolean;
  settings: CompanySettings;
};

export type SettingsVersion = {
  id: string;
  kind: "config" | "instructions" | "companyName" | "whatsappPhoneNumberId";
  createdAt: string;
  /** Null for the version that existed before versioning. */
  createdByEmail: string | null;
  viaSupport: boolean;
  restoredFromId: string | null;
  /** The one the company runs on now. */
  current: boolean;
  config: CompanyConfig | null;
  instructions: string | null;
  companyName: string | null;
  whatsappPhoneNumberId: string | null;
};

export type PromptPreview = {
  model: string;
  /** Who the prompt says is talking (may be empty), and for which company. */
  names: { assistant: string; company: string };
  system: string;
  turnContext: string;
  tool: { name: string; description: string; input_schema: unknown };
  knowledge: {
    files: number;
    chars: number;
    /** In the order the prompt lists them: "Proyectos / Tres Cruces / Precios.xlsx". */
    documents: { path: string; chars: number }[];
  };
};

export type HubspotSettings = {
  /** Off: no contact is created or updated, and the panel hides HubSpot in threads. */
  enabled: boolean;
  /** From HubSpot's account info, for the "Abrir en HubSpot" link. */
  portalId: string | null;
  uiDomain: string | null;
};

export type ConnectionCheckStatus = "ok" | "warning" | "error" | "skipped";

export type IntegrationCheck = {
  id: string;
  status: ConnectionCheckStatus;
  label: string;
  detail: string;
};

/** A Probar conexión result. `ready`: every check passed, possibly with warnings. */
export type IntegrationCheckResult = {
  ready: boolean;
  checks: IntegrationCheck[];
};

export type WhatsappConnectionCheck = IntegrationCheckResult & {
  webhookPath: string;
};

/** One body variable of a WhatsApp template: `{{1}}` or `{{first_name}}`. */
export type TemplateVariable = {
  key: string;
  named: boolean;
  /** Meta's sample value from the template submission. */
  example: string | null;
};

/** A WhatsApp template of the company's number. */
export type WhatsAppTemplate = {
  name: string;
  language: string;
  /** Meta's approval status: APPROVED, PENDING, PAUSED, REJECTED, or DISABLED. */
  status: string;
  /** Meta's category: MARKETING, UTILITY, or AUTHENTICATION. */
  category: string;
  headerText: string | null;
  bodyText: string;
  footerText: string | null;
  variables: TemplateVariable[];
  /** Why the panel cannot send it; null when it can. */
  unsupportedReason: string | null;
};

/** What Sincronizar historial brought in from Kapso. */
export type WhatsappHistorySyncResult = {
  conversationsFound: number;
  threadsCreated: number;
  threadsUpdated: number;
  messagesImported: number;
  messagesSkipped: number;
  pagesFetched: number;
  /** Stopped at the page limit while Kapso still had older messages. */
  truncated: boolean;
  /** Kapso kept answering 429: only the newest part of the 14 days was imported. */
  rateLimited: boolean;
};

export type IntegrationCheckTarget = "hubspot" | "anthropic" | "forms";

export type ModelSpend = {
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  usd: number | null;
};

export type AdvisorMetrics = {
  operatorId: string;
  email: string;
  assigned: number;
  pendingOver24h: number;
  contactedInRange: number;
  medianMinutesToContact: number | null;
};

export type FieldCompletionMetric = {
  key: string;
  name: string;
  required: boolean;
  collected: number;
  rate: number | null;
};

/** One company's metrics for a calendar range. Rates are 0..1; null when denominator is zero. */
export type CompanyMetrics = {
  company: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    assistantPaused: boolean;
  };
  range: { from: string; to: string; days: number };
  generatedAt: string;
  leads: number;
  leadsBySource: { whatsapp: number; form: number };
  leadsPerDay: {
    date: string;
    qualifying: number;
    to_contact: number;
    contacted: number;
    not_interested: number;
    disqualified: number;
    no_response: number;
  }[];
  funnel: {
    leads: number;
    qualified: number;
    qualificationRate: number | null;
    contacted: number;
    contactedRate: number | null;
    qualifying: number;
    toContact: number;
    notInterested: number;
    notInterestedRate: number | null;
    disqualified: number;
    noResponse: number;
  };
  forms: {
    leads: number;
    replied: number;
    replyRate: number | null;
  };
  outOfHours: number;
  outOfHoursRate: number | null;
  timeToContact: {
    count: number;
    medianMinutes: number | null;
    p90Minutes: number | null;
  };
  advisors: AdvisorMetrics[];
  assistant: {
    autonomousLeads: number;
    autonomyRate: number | null;
    nonTextLeads: number;
    nonTextRate: number | null;
    nonTextMessages: number;
    failedOutboundMessages: number;
    fieldCompletion: FieldCompletionMetric[];
  };
  queue: {
    toContact: number;
    unassigned: number;
    unassignedOver24h: number;
    oldestWaitingMinutes: number | null;
  };
  needsHuman: {
    total: number;
    pausedManually: number;
    byReason: Record<string, number>;
  };
  knowledge: {
    files: number;
    lastUploadAt: string | null;
    daysSinceLastUpload: number | null;
  };
  hubspot: { enabled: boolean; pending: number; failing: number };
  spend: {
    anthropic: {
      usd: number | null;
      realUsd: number | null;
      testUsd: number | null;
      calls: number;
      realCalls: number;
      testCalls: number;
      byModel: ModelSpend[];
      unpricedModels: string[];
      billedByPlatform?: boolean;
    };
    whatsapp: {
      usd: number;
      templates: number;
      serviceMessages: number;
      freeServiceMessages: number;
      billableServiceMessages: number;
      currentMonthTotalMessages: number;
    };
    kapso?: KapsoSpendMetrics;
    totalUsd: number;
    projectedMonthlyUsd: number | null;
    perLeadUsd: number | null;
    anthropicPerLeadUsd: number | null;
  };
};

/** Platform-admin comparison. `status=all` includes archived companies. */
export type CompaniesMetrics = {
  range: { from: string; to: string };
  rows: {
    company: {
      id: string;
      name: string;
      slug: string;
      archived: boolean;
      assistantPaused: boolean;
    };
    leads: number;
    qualificationRate: number | null;
    contactedRate: number | null;
    medianMinutesToContact: number | null;
    unassignedToContact: number;
    needsHuman: number;
    issuesCount: number;
    daysSinceLastUpload: number | null;
    spendUsd: number;
    anthropicUsd: number | null;
    kapso?: KapsoUsageSummary;
  }[];
};

/** Probar asistente: one message of the test chat. */
export type TestChatRole = "lead" | "assistant";

/** The simulated lead the test chat carries from turn to turn, as the engine would store it. */
export type TestLead = {
  state: "greeting" | "qualify" | "answer" | "handoff" | "closed";
  stage: LeadStage;
  collected: Record<string, string>;
  callTime: string | null;
  summary: string | null;
};

export type TestDraftOverride = {
  companyName?: string;
  config?: CompanyConfig;
  instructions?: string;
};

export type TestTurnRequest = {
  messages: Array<{ role: TestChatRole; body: string }>;
  lead?: TestLead;
  leadName?: string | null;
  draft?: TestDraftOverride;
};

export type TestTurnResponse = {
  /** What the lead would receive on WhatsApp (all bubbles joined). */
  reply: string;
  /** Separate WhatsApp bubbles to send in order. */
  replies: string[];
  /** What the model wrote when the lead gets a fixed line instead. */
  modelReply: string | null;
  /** Public files from Conocimiento that the assistant would send on this turn. */
  sentFiles: Array<{ id: string; path: string; format: string }>;
  /** Index in `replies` of the bubble the files go out right after, as on WhatsApp. */
  sentFilesAfterIndex?: number;
  lead: TestLead;
  model: {
    intent: "continue" | "qualified" | "not_interested" | "disqualified";
    callNow: boolean;
    needsHuman: boolean;
    forbiddenTopic: string | null;
  } | null;
  /** Why the real assistant would stop here and wait for a person. */
  stoppedReason: string | null;
  usage: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  } | null;
};

export type PushPreferences = {
  needsHuman: boolean;
  handedOff: boolean;
  pausedReply: boolean;
  newLead: boolean;
};

export type PushStatus = {
  configured: boolean;
  canSubscribe: boolean;
  vapidPublicKey: string | null;
  subscriptionCount: number;
  subscribedOnThisDevice: boolean;
  preferences: PushPreferences | null;
  companyName: string | null;
};

export type PushSubscriptionInput = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
};

export type PushTestResult = {
  sent: number;
  failed: number;
  removed: number;
};

/* -------------------------------------------------------------------------- */
/* Superadmin Platform Dashboard (`/internal/admin/*`)                         */
/* -------------------------------------------------------------------------- */

export type ClientBillingStatus = "active" | "trial" | "paused" | "cancelled";
export type ClientChargeKind =
  "subscription" | "anthropic_reimbursement" | "one_time";
export type ClientChargeStatus = "pending" | "paid" | "waived";
export type MonthPaymentStatus =
  "paid" | "pending" | "overdue" | "waived" | "none";

export type ClientInvoiceStatus = "issued" | "voided";

export type ChargeInvoiceRef = {
  id: string;
  number: string;
  status: ClientInvoiceStatus;
};

export type PlatformCostCategory =
  "infrastructure" | "ai" | "messaging" | "domain" | "software" | "other";

export type PlatformCostFrequency = "monthly" | "yearly" | "one_time";

export type AdminAlertKind =
  | "assistant_paused"
  | "integration_error"
  | "kapso_near_limit"
  | "overdue_charge";

export type AdminAlert = {
  kind: AdminAlertKind;
  severity: "warning" | "error";
  companyId: string;
  companyName: string;
  message: string;
};

export type AdminMonthlyFinancePoint = {
  month: string;
  billedCents: number;
  collectedCents: number;
  fixedCostsCents: number;
  absorbedAnthropicCents: number;
  totalCostsCents: number;
  netMarginCents: number;
};

export type AdminCompanyRow = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  archivedAt: string | null;
  assistantPaused: boolean;
  assistantPausedAt: string | null;
  assistantPausedByEmail: string | null;
  activeOperators: number;
  totalOperators: number;
  integrations: {
    whatsapp: boolean;
    anthropic: boolean;
    hubspot: "enabled" | "disabled" | "unconfigured" | boolean;
    knowledgeFiles: number;
  };
  kapso: KapsoUsageSummary;
  billing: {
    configured: boolean;
    monthlyFeeCents: number;
    status: ClientBillingStatus;
    anthropicPaidByPlatform: boolean;
    monthPaymentStatus: MonthPaymentStatus;
    monthAmountCents: number;
  };
};

export type AdminOverview = {
  month: string;
  currentMonth: string;
  kpis: {
    activeCompanies: number;
    archivedCompanies: number;
    totalActiveOperators: number;
    mrrCents: number;
    billedCents: number;
    collectedCents: number;
    pendingCents: number;
    overdueCents: number;
    overdueCount: number;
    fixedCostsCents: number;
    absorbedAnthropicCents: number;
    totalCostsCents: number;
    netMarginCents: number;
  };
  alerts: AdminAlert[];
  monthlyHistory: AdminMonthlyFinancePoint[];
  companies: AdminCompanyRow[];
};

export type CompanyBillingProfileDto = {
  configured?: boolean;
  monthlyFeeCents: number;
  billingDay: number;
  billingStartMonth: string | null;
  status: ClientBillingStatus;
  anthropicPaidByPlatform: boolean;
  notes: string | null;
};

export type ClientChargeDto = {
  /** Null or prefixed when synthesized from a company's billing profile before being recorded. */
  id: string | null;
  companyId: string;
  companyName?: string;
  companySlug?: string;
  month: string;
  kind: ClientChargeKind;
  description: string;
  amountCents: number;
  status: ClientChargeStatus;
  overdue?: boolean;
  effectiveStatus?: MonthPaymentStatus;
  synthetic?: boolean;
  dueDate: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
  notes: string | null;
  invoice?: ChargeInvoiceRef | null;
  createdAt?: string;
  updatedAt?: string;
};

export type AdminAuditEntryDto = {
  id: string;
  companyId: string | null;
  companySlug: string;
  companyName?: string | null;
  adminEmail: string;
  action: string;
  status: number | null;
  createdAt: string;
};

export type AdminCompanyDetail = {
  company: {
    id: string;
    name: string;
    slug: string;
    createdAt: string;
    archivedAt: string | null;
    assistantPaused: boolean;
    assistantPausedAt: string | null;
    assistantPausedByEmail: string | null;
    whatsappPhoneNumberId: string | null;
    hubspotEnabled: boolean;
  };
  integrations: {
    whatsapp: boolean;
    anthropic: boolean;
    hubspot: "enabled" | "disabled" | "unconfigured" | boolean;
    formLead: boolean;
    knowledgeFiles: number;
    lastKnowledgeUploadAt: string | null;
  };
  kapsoPlan: KapsoPlan;
  kapsoUsage: {
    tier: KapsoPlanTier;
    label: string;
    monthlyMessageLimit: number;
    monthlyPriceUsd: number;
    overagePerMessageUsd: number;
    currentMonthMessages: number;
    usageRatio: number;
    status: KapsoUsageStatus;
    projectedMonthMessages: number | null;
  };
  billingProfile: CompanyBillingProfileDto | null;
  charges: ClientChargeDto[];
  invoices?: ClientInvoiceDto[];
  quickStats: {
    leadsLast30d: number;
    unassignedToContact: number;
    needsHuman: number;
    anthropicUsdLast30d: number | null;
    anthropicUsdCurrentMonth: number | null;
  };
  recentAudit: AdminAuditEntryDto[];
};

export type AdminUserRow = {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  companyArchived: boolean;
  email: string;
  hasLogin: boolean;
  confirmed: boolean;
  lastSignInAt: string | null;
  platformAdmin: boolean;
  archivedAt: string | null;
  invitedAt: string | null;
  inviteError: string | null;
  createdAt: string;
};

export type AdminBillingMonthResponse = {
  month: string;
  summary: {
    mrrCents: number;
    billedCents: number;
    collectedCents: number;
    pendingCents: number;
    overdueCents: number;
    overdueCount: number;
    paidCount: number;
    pendingCount: number;
  };
  charges: ClientChargeDto[];
  monthlyHistory: AdminMonthlyFinancePoint[];
};

export type PlatformCostDto = {
  id: string;
  name: string;
  category: PlatformCostCategory;
  frequency: PlatformCostFrequency;
  amountCents: number;
  monthlyEquivalentCents?: number;
  startMonth: string;
  endMonth: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AbsorbedAnthropicRow = {
  companyId: string;
  companyName: string;
  companySlug: string;
  calls: number;
  usdCents: number;
};

export type AdminCostsMonthResponse = {
  month: string;
  summary: {
    fixedCostsCents: number;
    absorbedAnthropicCents: number;
    totalCostsCents: number;
  };
  activeCosts: PlatformCostDto[];
  allCosts: PlatformCostDto[];
  absorbedAnthropic: AbsorbedAnthropicRow[];
};

export type CreateClientChargeInput = {
  companyId: string;
  month: string;
  kind: ClientChargeKind;
  description: string;
  amountCents: number;
  status?: ClientChargeStatus;
  dueDate?: string | null;
  paidAt?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
};

export type UpdateClientChargeInput = {
  description?: string;
  amountCents?: number;
  status?: ClientChargeStatus;
  dueDate?: string | null;
  paidAt?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
};

export type MarkCompanyPaidInput = {
  month: string;
  kind?: "subscription" | "anthropic_reimbursement";
  amountCents?: number;
  paymentMethod?: string | null;
  notes?: string | null;
  paidAt?: string | null;
};

export type CreatePlatformCostInput = {
  name: string;
  category: PlatformCostCategory;
  frequency: PlatformCostFrequency;
  amountCents: number;
  startMonth: string;
  endMonth?: string | null;
  notes?: string | null;
};

export type UpdatePlatformCostInput = {
  name?: string;
  category?: PlatformCostCategory;
  frequency?: PlatformCostFrequency;
  amountCents?: number;
  startMonth?: string;
  endMonth?: string | null;
  notes?: string | null;
  effectiveFromMonth?: string;
};

export type PlatformBillingSettingsDto = {
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  issuerAddress: string | null;
  paymentDetails: string | null;
  footerNotes: string | null;
  invoicePrefix: string;
  updatedAt: string | null;
};

export type UpdatePlatformBillingSettingsInput = {
  issuerName: string;
  issuerEmail?: string | null;
  issuerPhone?: string | null;
  issuerAddress?: string | null;
  paymentDetails?: string | null;
  footerNotes?: string | null;
  invoicePrefix?: string;
};

export type ClientInvoiceItemDto = {
  id: string;
  chargeId: string | null;
  sortOrder: number;
  description: string;
  periodMonth: string | null;
  amountCents: number;
};

export type ClientInvoiceDto = {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  number: string;
  status: ClientInvoiceStatus;
  issueDate: string;
  dueDate: string | null;
  recipientName: string;
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  issuerAddress: string | null;
  paymentDetails: string | null;
  footerNotes: string | null;
  notes: string | null;
  totalCents: number;
  voidedAt: string | null;
  voidReason: string | null;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
  items: ClientInvoiceItemDto[];
  linkedChargeIds: string[];
};

export type CreateInvoiceChargeRefInput =
  | {
      type: "persisted";
      chargeId: string;
      description?: string;
    }
  | {
      type: "expected";
      month: string;
      kind: "subscription" | "anthropic_reimbursement";
      description?: string;
      amountCents?: number;
    };

export type CreateClientInvoiceInput = {
  companyId: string;
  charges: CreateInvoiceChargeRefInput[];
  recipientName?: string;
  issueDate?: string;
  dueDate?: string | null;
  notes?: string | null;
};

/* -------------------------------------------------------------------------- */
/* Client Billing (`/internal/billing`)                                        */
/* -------------------------------------------------------------------------- */

export type ClientBillingPlan = {
  configured: boolean;
  monthlyFeeCents: number;
  billingDay: number;
  billingStartMonth: string | null;
  status: ClientBillingStatus;
  anthropicPaidByPlatform: boolean;
};

export type ClientBillingSummary = {
  currentMonth: string;
  pendingCents: number;
  overdueCents: number;
  overdueCount: number;
  pendingCount: number;
  paidCents: number;
  paidCount: number;
  issuedInvoicesCount: number;
  nextDueDate: string | null;
};

export type ClientBillingChargeDto = {
  id: string | null;
  synthetic: boolean;
  month: string;
  kind: ClientChargeKind;
  description: string;
  amountCents: number;
  status: ClientChargeStatus;
  overdue: boolean;
  effectiveStatus: MonthPaymentStatus;
  dueDate: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
  invoice: { id: string; number: string } | null;
};

export type ClientBillingInvoiceItemDto = {
  id: string;
  description: string;
  periodMonth: string | null;
  amountCents: number;
};

export type ClientBillingInvoiceDto = {
  id: string;
  number: string;
  issueDate: string;
  dueDate: string | null;
  recipientName: string;
  notes: string | null;
  totalCents: number;
  updatedAt: string;
  items: ClientBillingInvoiceItemDto[];
};

export type ClientPaymentInfoDto = {
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  paymentDetails: string | null;
};

export type ClientBillingOverview = {
  company: { id: string; name: string };
  plan: ClientBillingPlan;
  summary: ClientBillingSummary;
  paymentInfo: ClientPaymentInfoDto | null;
  charges: ClientBillingChargeDto[];
  invoices: ClientBillingInvoiceDto[];
};
