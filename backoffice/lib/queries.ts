"use client";

import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { ApiError, API_URL, apiFetch } from "./api";
import { useAuth } from "./auth";
import {
  activeCompanyIdFor,
  COMPANY_ID_HEADER,
  pinOperatorCompany,
} from "./support";
import type {
  AdminAuditEntryDto,
  AdminBillingMonthResponse,
  AdminCompanyDetail,
  AdminCostsMonthResponse,
  AdminOverview,
  AdminUserRow,
  Assignee,
  AssistantStatus,
  AuthUserRemoval,
  ChatMessage,
  ClientBillingOverview,
  ClientChargeDto,
  ClientInvoiceDto,
  CompanyBillingProfileDto,
  CreateClientChargeInput,
  CreateClientInvoiceInput,
  CreatePlatformCostInput,
  KapsoPlan,
  KnowledgeFile,
  KnowledgeFolder,
  KnowledgeList,
  KnowledgeVisibility,
  LeadField,
  LeadStage,
  MarkCompanyPaidInput,
  CompaniesList,
  CompanyConfig,
  CompanyListStatus,
  CompanySettings,
  CompanySummary,
  CreateCompanyInput,
  CreateCompanyResult,
  DeleteCompanyResult,
  Me,
  Operator,
  OperatorWrite,
  PlatformBillingSettingsDto,
  PlatformCostDto,
  SettingsOptions,
  PromptPreview,
  SecretName,
  SecretStatus,
  SecretsList,
  SettingsSaveResult,
  SettingsVersion,
  Thread,
  ThreadDetail,
  ThreadFilters,
  ThreadNote,
  ThreadsPage,
  ThreadsSummary,
  HubspotSettings,
  IntegrationCheckResult,
  IntegrationCheckTarget,
  WhatsappConnectionCheck,
  WhatsappHistorySyncResult,
  WhatsAppTemplate,
  CompaniesMetrics,
  CompanyMetrics,
  PushPreferences,
  PushStatus,
  PushSubscriptionInput,
  PushTestResult,
  TestTurnRequest,
  TestTurnResponse,
  UpdateClientChargeInput,
  UpdatePlatformBillingSettingsInput,
  UpdatePlatformCostInput,
  UpdateThreadLeadInput,
} from "./types";

/** Lists refresh every 10 s and an open conversation every 5 s; at this volume polling is enough. */
export const LIST_POLL_MS = 10_000;
export const THREAD_POLL_MS = 5_000;
export const ME_POLL_MS = 30_000;

const BLOCKED_CODES = new Set([
  "operator_archived",
  "company_archived",
  "company_not_accessible",
]);

export function useApi() {
  const { getToken, signOut, email } = useAuth();
  const client = useQueryClient();
  return useCallback(
    async <T>(path: string, init?: RequestInit): Promise<T> => {
      // Read when the request starts: leaving a company while the token loads must not move it.
      const companyId = activeCompanyIdFor(email);
      const token = await getToken();
      if (!token) {
        await signOut();
        throw new ApiError(401, "Tu sesión terminó. Vuelve a entrar.");
      }
      try {
        return await apiFetch<T>(path, token, {
          ...init,
          headers: {
            ...(companyId ? { [COMPANY_ID_HEADER]: companyId } : {}),
            ...init?.headers,
          },
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) await signOut();
        // Archived or removed while the panel was open: /me says so, and the layout handles it.
        if (
          error instanceof ApiError &&
          error.code &&
          BLOCKED_CODES.has(error.code) &&
          !path.startsWith("/internal/me")
        )
          void client.invalidateQueries({ queryKey: ["me"] });
        throw error;
      }
    },
    [getToken, signOut, email, client],
  );
}

export function useMe() {
  const api = useApi();
  const { email, status } = useAuth();
  return useQuery({
    queryKey: ["me", email],
    enabled: status === "signed_in" && Boolean(email),
    queryFn: async () => {
      const me = await api<Me>("/internal/me");
      if (!me.supportAccess && me.company && email)
        pinOperatorCompany(me.company.id, email);
      return me;
    },
    staleTime: 15_000,
    refetchInterval: ME_POLL_MS,
    retry: (count, error) =>
      !(
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500
      ) && count < 3,
  });
}

export function useThreadsSummary(enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["threads", "summary"],
    enabled,
    queryFn: () => api<ThreadsSummary>("/internal/threads/summary"),
    refetchInterval: LIST_POLL_MS,
  });
}

export function useThreads(filters: ThreadFilters) {
  const api = useApi();
  const { stage, bot, assignee, search } = filters;
  return useInfiniteQuery({
    queryKey: ["threads", "list", stage, bot, assignee, search],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ stage, bot, assignee, limit: "50" });
      if (search) params.set("search", search);
      if (pageParam) params.set("cursor", pageParam);
      return api<ThreadsPage>(`/internal/threads?${params}`);
    },
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: LIST_POLL_MS,
  });
}

export function useThread(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: ["threads", "detail", id],
    queryFn: () => api<ThreadDetail>(`/internal/threads/${id}`),
    refetchInterval: THREAD_POLL_MS,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

export type ThreadAction =
  "pause" | "resume" | "clear-needs-human" | "crm-sync" | "take";

export function useThreadAction(id: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: ThreadAction) =>
      api<{ thread: Thread }>(`/internal/threads/${id}/${action}`, {
        method: "POST",
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["threads"] }),
  });
}

/** Active operators of the company, for "Asignar a…". */
export function useAssignees() {
  const api = useApi();
  return useQuery({
    queryKey: ["threads", "assignees"],
    queryFn: () =>
      api<{ assignees: Assignee[] }>("/internal/threads/assignees"),
    staleTime: 60_000,
  });
}

/** `operatorId` null leaves the thread with nobody. */
export function useAssignThread(id: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (operatorId: string | null) =>
      api<{ thread: Thread }>(`/internal/threads/${id}/assign`, {
        method: "POST",
        body: JSON.stringify({ operatorId }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["threads"] }),
  });
}

/** A person picks the lead stage, in any direction. */
export function useChangeStage(id: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (stage: LeadStage) =>
      api<{ thread: Thread }>(`/internal/threads/${id}/stage`, {
        method: "POST",
        body: JSON.stringify({ stage }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["threads"] }),
  });
}

/** Probar asistente: one turn of the test chat. Its Anthropic usage counts in Métricas. */
export function useAssistantTestTurn() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TestTurnRequest) =>
      api<TestTurnResponse>("/internal/assistant-test/turn", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: (response) => {
      if (response.usage)
        void client.invalidateQueries({ queryKey: ["metrics"] });
    },
  });
}

export type SendMessageInput =
  string | { body?: string; file?: File; knowledgeFileId?: string };

/** An operator writes text or sends media to the lead through the company's WhatsApp number. */
export function useSendMessage(id: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SendMessageInput) => {
      if (typeof input !== "string" && input.file) {
        const form = new FormData();
        if (input.body?.trim()) form.append("body", input.body.trim());
        form.append("file", input.file);
        return api<{ thread: Thread; message: ChatMessage }>(
          `/internal/threads/${id}/messages`,
          { method: "POST", body: form },
        );
      }
      const payload =
        typeof input === "string"
          ? { body: input }
          : {
              ...(input.body?.trim() ? { body: input.body.trim() } : {}),
              ...(input.knowledgeFileId
                ? { knowledgeFileId: input.knowledgeFileId }
                : {}),
            };
      return api<{ thread: Thread; message: ChatMessage }>(
        `/internal/threads/${id}/messages`,
        { method: "POST", body: JSON.stringify(payload) },
      );
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["threads"] }),
  });
}

/**
 * Templates of the company's WhatsApp number, read from Kapso when asked for. Defaults to
 * approved templates; pass `includeAll: true` in Configuración to see pending or rejected ones.
 */
export function useWhatsappTemplates(
  enabled: boolean,
  options?: { includeAll?: boolean },
) {
  const api = useApi();
  const includeAll = Boolean(options?.includeAll);
  return useQuery({
    queryKey: ["whatsapp", "templates", includeAll ? "all" : "approved"],
    queryFn: () =>
      api<{ templates: WhatsAppTemplate[] }>(
        includeAll
          ? "/internal/whatsapp/templates?includeAll=true"
          : "/internal/whatsapp/templates",
      ),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export type SendTemplateInput = {
  name: string;
  language: string;
  parameters: string[];
};

/** Sends an approved template to the lead, even after the 24-hour window. Pauses the assistant. */
export function useSendTemplate(id: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SendTemplateInput) =>
      api<{ thread: Thread; message: ChatMessage }>(
        `/internal/threads/${id}/templates`,
        { method: "POST", body: JSON.stringify(input) },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["metrics"] });
      return client.invalidateQueries({ queryKey: ["threads"] });
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        (error.code === "template_not_found" ||
          error.code === "template_unsupported")
      ) {
        void client.invalidateQueries({ queryKey: ["whatsapp", "templates"] });
      }
    },
  });
}

/** Downloads an authenticated binary endpoint (message media or knowledge file) as a Blob. */
export function useFetchBlob() {
  const { getToken, email } = useAuth();
  return useCallback(
    async (path: string): Promise<Blob> => {
      const companyId = activeCompanyIdFor(email);
      const token = await getToken();
      if (!token)
        throw new ApiError(401, "Tu sesión terminó. Vuelve a entrar.");
      const response = await fetch(`${API_URL}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(companyId ? { [COMPANY_ID_HEADER]: companyId } : {}),
        },
      });
      if (!response.ok) {
        const contentType = response.headers.get("content-type") ?? "";
        let message = "No se pudo descargar el archivo.";
        let code: string | undefined;
        if (contentType.includes("application/json")) {
          const json = (await response.json().catch(() => null)) as {
            error?: { message?: string; code?: string };
          } | null;
          if (json?.error?.message) message = json.error.message;
          code = json?.error?.code;
        }
        throw new ApiError(response.status, message, code);
      }
      return response.blob();
    },
    [getToken, email],
  );
}

/** Applies a write to the open thread right away; the next poll confirms it. */
function patchThreadDetail(
  client: QueryClient,
  id: string,
  apply: (detail: ThreadDetail) => ThreadDetail,
) {
  client.setQueryData<ThreadDetail>(["threads", "detail", id], (detail) =>
    detail ? apply(detail) : detail,
  );
  return client.invalidateQueries({ queryKey: ["threads", "detail", id] });
}

/** An internal note: the team sees it, the lead and the assistant never do. */
export function useCreateThreadNote(threadId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: string) =>
      api<{ note: ThreadNote }>(`/internal/threads/${threadId}/notes`, {
        method: "POST",
        body: JSON.stringify({ body }),
      }),
    onSuccess: ({ note }) =>
      patchThreadDetail(client, threadId, (detail) => ({
        ...detail,
        notes: detail.notes.some((item) => item.id === note.id)
          ? detail.notes.map((item) => (item.id === note.id ? note : item))
          : [...detail.notes, note],
      })),
  });
}

export function useUpdateThreadNote(threadId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ noteId, body }: { noteId: string; body: string }) =>
      api<{ note: ThreadNote }>(
        `/internal/threads/${threadId}/notes/${noteId}`,
        { method: "PATCH", body: JSON.stringify({ body }) },
      ),
    onSuccess: ({ note }) =>
      patchThreadDetail(client, threadId, (detail) => ({
        ...detail,
        notes: detail.notes.map((item) => (item.id === note.id ? note : item)),
      })),
  });
}

export function useDeleteThreadNote(threadId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) =>
      api<void>(`/internal/threads/${threadId}/notes/${noteId}`, {
        method: "DELETE",
      }),
    onSuccess: (_data, noteId) =>
      patchThreadDetail(client, threadId, (detail) => ({
        ...detail,
        notes: detail.notes.filter((item) => item.id !== noteId),
      })),
  });
}

/** A person edits the lead's contact or collected items; the list shows the new name and email. */
export function useUpdateThreadLead(threadId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateThreadLeadInput) =>
      api<{ thread: Thread; fields: LeadField[] }>(
        `/internal/threads/${threadId}`,
        { method: "PATCH", body: JSON.stringify(input) },
      ),
    onSuccess: ({ thread, fields }) => {
      client.setQueryData<ThreadDetail>(
        ["threads", "detail", threadId],
        (detail) => (detail ? { ...detail, thread, fields } : detail),
      );
      return client.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useDeleteThread() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<void>(`/internal/threads/${id}`, { method: "DELETE" }),
    onSuccess: (_data, id) => {
      client.removeQueries({ queryKey: ["threads", "detail", id] });
      return client.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useKnowledgeFiles() {
  const api = useApi();
  return useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<KnowledgeList>("/internal/knowledge/files"),
  });
}

export function useKnowledgeFileText(id: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: ["knowledge", "file", id],
    enabled: id !== null,
    queryFn: () =>
      api<{ file: KnowledgeFile & { text: string } }>(
        `/internal/knowledge/files/${id}`,
      ),
  });
}

type UploadResult = { file: KnowledgeFile; replaced: boolean };

/** Knowledge changes what the prompt preview shows, so both refresh. */
function refreshKnowledge(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: ["settings", "prompt"] });
  return client.invalidateQueries({ queryKey: ["knowledge"] });
}

export function useUploadKnowledgeFile() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      file,
      replaceId,
      folderId,
      visibility,
      includeInPrompt,
      description,
    }: {
      file: File;
      replaceId?: string;
      /** Where a new upload goes; null or missing is the root. */
      folderId?: string | null;
      visibility?: KnowledgeVisibility;
      includeInPrompt?: boolean;
      description?: string;
    }) => {
      const body = new FormData();
      if (folderId) body.append("folderId", folderId);
      if (visibility) body.append("visibility", visibility);
      if (includeInPrompt !== undefined)
        body.append("includeInPrompt", String(includeInPrompt));
      if (description) body.append("description", description);
      body.append("file", file);
      return replaceId
        ? api<UploadResult>(`/internal/knowledge/files/${replaceId}`, {
            method: "PUT",
            body,
          })
        : api<UploadResult>("/internal/knowledge/files", {
            method: "POST",
            body,
          });
    },
    onSuccess: () => refreshKnowledge(client),
  });
}

export type CreateKnowledgeDocumentInput = {
  name: string;
  content: string;
  folderId?: string | null;
  visibility?: KnowledgeVisibility;
  includeInPrompt?: boolean;
  description?: string | null;
};

export function useCreateKnowledgeDocument() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateKnowledgeDocumentInput) =>
      api<{ file: KnowledgeFile }>("/internal/knowledge/documents", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => refreshKnowledge(client),
  });
}

export type UpdateKnowledgeDocumentInput = {
  id: string;
  content: string;
  name?: string;
  description?: string | null;
};

export function useUpdateKnowledgeDocument() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateKnowledgeDocumentInput) =>
      api<{ file: KnowledgeFile }>(`/internal/knowledge/documents/${id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess: () => refreshKnowledge(client),
  });
}

export type CreateKnowledgeSpreadsheetInput = {
  name: string;
  format: "xlsx" | "csv";
  bytes: Uint8Array;
  folderId?: string | null;
  description?: string | null;
};

export function useCreateKnowledgeSpreadsheet() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      name,
      format,
      bytes,
      folderId,
      description,
    }: CreateKnowledgeSpreadsheetInput) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const body = new FormData();
      body.append("name", name);
      body.append("format", format);
      if (folderId) body.append("folderId", folderId);
      const trimmedDescription = description?.trim();
      if (trimmedDescription) body.append("description", trimmedDescription);
      const uploadFileName = name.toLowerCase().endsWith(".xlsx")
        ? name
        : `${name.replace(/\.csv$/i, "") || "hoja"}.xlsx`;
      body.append(
        "file",
        new File([copy], uploadFileName, {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      return api<{ file: KnowledgeFile }>("/internal/knowledge/spreadsheets", {
        method: "POST",
        body,
      });
    },
    onSuccess: () => refreshKnowledge(client),
  });
}

export type SaveKnowledgeSpreadsheetInput = {
  id: string;
  bytes: Uint8Array;
  fileName: string;
  onPersisted?: (savedFile: KnowledgeFile) => void;
};

export function useSaveKnowledgeSpreadsheet() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, bytes, fileName }: SaveKnowledgeSpreadsheetInput) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const body = new FormData();
      body.append(
        "file",
        new File([copy], fileName, {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      return api<{ file: KnowledgeFile }>(
        `/internal/knowledge/files/${id}/spreadsheet`,
        {
          method: "PUT",
          body,
        },
      );
    },
    onSuccess: (result, { id, onPersisted }) => {
      onPersisted?.(result.file);
      void client.invalidateQueries({ queryKey: ["knowledge", "file", id] });
      return refreshKnowledge(client);
    },
  });
}

export function useDeleteKnowledgeFile() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<void>(`/internal/knowledge/files/${id}`, { method: "DELETE" }),
    onSuccess: () => refreshKnowledge(client),
  });
}

/** Applies a rename or move to the cached list right away and puts it back if the API refuses. */
function optimisticKnowledge(
  client: ReturnType<typeof useQueryClient>,
  apply: (list: KnowledgeList) => KnowledgeList,
) {
  return async () => {
    await client.cancelQueries({ queryKey: ["knowledge"], exact: true });
    const previous = client.getQueryData<KnowledgeList>(["knowledge"]);
    if (previous) client.setQueryData(["knowledge"], apply(previous));
    return { previous };
  };
}

export type KnowledgeFileChange = {
  id: string;
  name?: string;
  folderId?: string | null;
  visibility?: KnowledgeVisibility;
  includeInPrompt?: boolean;
  description?: string | null;
};

export function useUpdateKnowledgeFile() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...change }: KnowledgeFileChange) =>
      api<{ file: KnowledgeFile }>(`/internal/knowledge/files/${id}`, {
        method: "PATCH",
        body: JSON.stringify(change),
      }),
    onMutate: (change) =>
      change.folderId === undefined
        ? { previous: undefined }
        : optimisticKnowledge(client, (list) => ({
            ...list,
            files: list.files.map((file) =>
              file.id === change.id
                ? { ...file, folderId: change.folderId ?? null }
                : file,
            ),
          }))(),
    onError: (_error, _change, context) => {
      if (context?.previous)
        client.setQueryData(["knowledge"], context.previous);
    },
    onSettled: () => refreshKnowledge(client),
  });
}

export function useCreateKnowledgeFolder() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; parentId: string | null }) =>
      api<{ folder: KnowledgeFolder }>("/internal/knowledge/folders", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => refreshKnowledge(client),
  });
}

export type KnowledgeFolderChange = {
  id: string;
  name?: string;
  parentId?: string | null;
};

export function useUpdateKnowledgeFolder() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...change }: KnowledgeFolderChange) =>
      api<{ folder: KnowledgeFolder }>(`/internal/knowledge/folders/${id}`, {
        method: "PATCH",
        body: JSON.stringify(change),
      }),
    onMutate: (change) =>
      change.parentId === undefined
        ? { previous: undefined }
        : optimisticKnowledge(client, (list) => ({
            ...list,
            folders: list.folders.map((folder) =>
              folder.id === change.id
                ? { ...folder, parentId: change.parentId ?? null }
                : folder,
            ),
          }))(),
    onError: (_error, _change, context) => {
      if (context?.previous)
        client.setQueryData(["knowledge"], context.previous);
    },
    onSettled: () => refreshKnowledge(client),
  });
}

export function useDeleteKnowledgeFolder() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ deletedFolders: number; deletedFiles: number }>(
        `/internal/knowledge/folders/${id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => refreshKnowledge(client),
  });
}

/** The HubSpot token also changes the account behind the record link. */
function refreshSecrets(
  client: ReturnType<typeof useQueryClient>,
  input: SecretName | { name: SecretName },
) {
  const name = typeof input === "string" ? input : input.name;
  if (name === "hubspotAccessToken") {
    void client.invalidateQueries({ queryKey: ["settings"] });
    void client.invalidateQueries({ queryKey: ["threads"] });
  }
  if (name === "kapsoApiKey") {
    void client.invalidateQueries({ queryKey: ["whatsapp", "templates"] });
  }
  return client.invalidateQueries({ queryKey: ["secrets"] });
}

export function useSecrets() {
  const api = useApi();
  return useQuery({
    queryKey: ["secrets"],
    queryFn: () => api<SecretsList>("/internal/secrets"),
  });
}

export function useSetSecret() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, value }: { name: SecretName; value: string }) =>
      api<{ secret: SecretStatus }>(`/internal/secrets/${name}`, {
        method: "PUT",
        body: JSON.stringify({ value }),
      }),
    onSuccess: (_result, input) => refreshSecrets(client, input),
  });
}

export function useCompanies(enabled: boolean, status: CompanyListStatus) {
  const api = useApi();
  return useQuery({
    queryKey: ["companies", "list", status],
    enabled,
    queryFn: () => api<CompaniesList>(`/internal/companies?status=${status}`),
  });
}

export function useCreateCompany() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCompanyInput) =>
      api<CreateCompanyResult>("/internal/companies", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      return client.invalidateQueries({ queryKey: ["companies"] });
    },
  });
}

export function useCompanyAction() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      companyId,
      action,
    }: {
      companyId: string;
      action: "archive" | "restore";
    }) =>
      api<{ company: CompanySummary }>(
        `/internal/companies/${companyId}/${action}`,
        { method: "POST" },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      return client.invalidateQueries({ queryKey: ["companies"] });
    },
  });
}

export function useDeleteCompany() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      companyId,
      confirmSlug,
    }: {
      companyId: string;
      confirmSlug: string;
    }) =>
      api<DeleteCompanyResult>(`/internal/companies/${companyId}`, {
        method: "DELETE",
        body: JSON.stringify({ confirmSlug }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      return client.invalidateQueries({ queryKey: ["companies"] });
    },
  });
}

export function useOperators(companyId: string) {
  const api = useApi();
  return useQuery({
    queryKey: ["companies", "operators", companyId],
    queryFn: () =>
      api<{ operators: Operator[] }>(
        `/internal/companies/${companyId}/operators`,
      ),
  });
}

/** Operator changes also refresh the company list and /me (so the company switcher stays current). */
function useOperatorMutation<TInput, TResult>(
  request: (api: ReturnType<typeof useApi>, input: TInput) => Promise<TResult>,
) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => request(api, input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      return client.invalidateQueries({ queryKey: ["companies"] });
    },
  });
}

export function useAddOperator(companyId: string) {
  return useOperatorMutation((api, email: string) =>
    api<OperatorWrite>(`/internal/companies/${companyId}/operators`, {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  );
}

export function useResendInvite(companyId: string) {
  return useOperatorMutation((api, operatorId: string) =>
    api<OperatorWrite>(
      `/internal/companies/${companyId}/operators/${operatorId}/invite`,
      { method: "POST" },
    ),
  );
}

export function useOperatorArchive(companyId: string) {
  return useOperatorMutation(
    (api, input: { operatorId: string; action: "archive" | "restore" }) =>
      api<{ operator: Operator }>(
        `/internal/companies/${companyId}/operators/${input.operatorId}/${input.action}`,
        { method: "POST" },
      ),
  );
}

export function useDeleteOperator(companyId: string) {
  return useOperatorMutation((api, operatorId: string) =>
    api<{ authUser: AuthUserRemoval }>(
      `/internal/companies/${companyId}/operators/${operatorId}`,
      { method: "DELETE" },
    ),
  );
}

export function useSettingsOptions() {
  const api = useApi();
  return useQuery({
    queryKey: ["settings", "options"],
    queryFn: () => api<SettingsOptions>("/internal/settings/options"),
    staleTime: 10 * 60_000,
  });
}

export function useSettings(enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["settings"],
    enabled,
    queryFn: () => api<CompanySettings>("/internal/settings"),
  });
}

export function useSettingsVersions() {
  const api = useApi();
  return useQuery({
    queryKey: ["settings", "versions"],
    queryFn: () =>
      api<{ versions: SettingsVersion[] }>("/internal/settings/versions"),
  });
}

export function usePromptPreview() {
  const api = useApi();
  return useQuery({
    queryKey: ["settings", "prompt"],
    queryFn: () => api<PromptPreview>("/internal/settings/prompt"),
  });
}

/** Saving or restoring refreshes the settings, their versions, and the assembled prompt. */
function useSettingsMutation<T>(
  request: (
    api: ReturnType<typeof useApi>,
    input: T,
  ) => Promise<SettingsSaveResult>,
) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: T) => request(api, input),
    onSuccess: (result) => {
      client.setQueryData(["settings"], result.settings);
      // The company's name also shows in the sidebar, the support bar, and Empresas.
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["companies"] });
      void client.invalidateQueries({ queryKey: ["metrics"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      void client.invalidateQueries({ queryKey: ["billing"] });
      void client.invalidateQueries({ queryKey: ["whatsapp", "templates"] });
      return client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}

/**
 * Leaving `companyName` or `whatsappPhoneNumberId` out keeps the stored one; a null id clears it.
 */
export function useSaveConfig() {
  return useSettingsMutation(
    (
      api,
      input: {
        config: CompanyConfig;
        companyName?: string;
        whatsappPhoneNumberId?: string | null;
      },
    ) =>
      api<SettingsSaveResult>("/internal/settings/config", {
        method: "PUT",
        body: JSON.stringify({
          ...input.config,
          ...(input.companyName !== undefined
            ? { companyName: input.companyName }
            : {}),
          ...(input.whatsappPhoneNumberId !== undefined
            ? { whatsappPhoneNumberId: input.whatsappPhoneNumberId }
            : {}),
        }),
      }),
  );
}

export function useSaveInstructions() {
  return useSettingsMutation((api, instructions: string) =>
    api<SettingsSaveResult>("/internal/settings/instructions", {
      method: "PUT",
      body: JSON.stringify({ instructions }),
    }),
  );
}

export function useRestoreSettingsVersion() {
  return useSettingsMutation((api, versionId: string) =>
    api<SettingsSaveResult>(
      `/internal/settings/versions/${versionId}/restore`,
      {
        method: "POST",
      },
    ),
  );
}

export function useClearSecret() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: SecretName) =>
      api<{ secret: SecretStatus }>(`/internal/secrets/${name}`, {
        method: "DELETE",
      }),
    onSuccess: (_result, input) => refreshSecrets(client, input),
  });
}

/** Asks Kapso about the company's number and webhook. Run on demand: Kapso rate-limits it. */
export function useWhatsappConnectionCheck() {
  const api = useApi();
  return useMutation({
    mutationFn: () =>
      api<WhatsappConnectionCheck>("/internal/whatsapp/connection-check"),
  });
}

/**
 * Imports the number's past conversations from Kapso. Conversaciones and Métricas refresh so the
 * imported threads show at once.
 */
export function useSyncWhatsappHistory() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<WhatsappHistorySyncResult>("/internal/whatsapp/sync-history", {
        method: "POST",
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["threads"] });
      void client.invalidateQueries({ queryKey: ["metrics"] });
    },
  });
}

/**
 * Probar conexión for HubSpot, Anthropic, or Formularios. Read-only on the provider's side; the
 * HubSpot one saves the account it finds, so settings and threads refresh for the record link.
 */
export function useIntegrationCheck(target: IntegrationCheckTarget) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<IntegrationCheckResult>(`/internal/integrations/${target}/check`, {
        method: "POST",
      }),
    onSuccess: () => {
      if (target !== "hubspot") return;
      void client.invalidateQueries({ queryKey: ["settings"] });
      void client.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useSetHubspotEnabled() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      api<{ hubspot: HubspotSettings }>("/internal/integrations/hubspot", {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["threads"] });
      return client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}

export function useSetAssistantPaused() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (paused: boolean) =>
      api<{ assistant: AssistantStatus }>(
        "/internal/settings/assistant-paused",
        {
          method: "PUT",
          body: JSON.stringify({ paused }),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["companies"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      return client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}

export function useSetCompanyAssistantPaused() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      companyId,
      paused,
    }: {
      companyId: string;
      paused: boolean;
    }) =>
      api<{ company: CompanySummary }>(
        `/internal/companies/${companyId}/assistant-paused`,
        {
          method: "PUT",
          body: JSON.stringify({ paused }),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["settings"] });
      void client.invalidateQueries({ queryKey: ["admin"] });
      return client.invalidateQueries({ queryKey: ["companies"] });
    },
  });
}

function withQuery(
  path: string,
  params: Record<string, string | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/** Company metrics. Omit `from`/`to` to let the API default to the last 30 days. */
export function useMetrics(
  params: { from?: string; to?: string; companyId?: string },
  enabled = true,
) {
  const api = useApi();
  const { from, to, companyId } = params;
  return useQuery({
    queryKey: ["metrics", companyId ?? "own", from, to],
    enabled,
    queryFn: () =>
      api<CompanyMetrics>(
        withQuery("/internal/metrics", { from, to, companyId }),
      ),
  });
}

/** Every company, for a platform admin. `enabled` is false for a company operator. */
export function useCompaniesMetrics(
  params: { from?: string; to?: string; status: "active" | "all" },
  enabled: boolean,
) {
  const api = useApi();
  const { from, to, status } = params;
  return useQuery({
    queryKey: ["metrics", "companies", status, from, to],
    enabled,
    queryFn: () =>
      api<CompaniesMetrics>(
        withQuery("/internal/metrics/companies", { from, to, status }),
      ),
  });
}

export function usePushStatus(endpoint: string | null, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["push", "status", endpoint ?? "none"],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<PushStatus>(
        withQuery("/internal/push/status", { endpoint: endpoint ?? undefined }),
      ),
  });
}

export function useRegisterPushSubscription() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: PushSubscriptionInput) =>
      api<{ ok: true; subscriptionCount: number }>(
        "/internal/push/subscriptions",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ["push"] }),
  });
}

export function useDeletePushSubscription() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (endpoint: string) =>
      api<{ ok: true; removed: number }>("/internal/push/subscriptions", {
        method: "DELETE",
        body: JSON.stringify({ endpoint }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["push"] }),
  });
}

export function useUpdatePushPreferences() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<PushPreferences>) =>
      api<{ preferences: PushPreferences }>("/internal/push/preferences", {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["push"] }),
  });
}

export function useSendTestPush() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (endpoint?: string) =>
      api<PushTestResult>("/internal/push/test", {
        method: "POST",
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["push"] }),
  });
}

/** Client-facing billing overview for the active company (`/settings?tab=billing`). */
export function useClientBilling(enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["billing"],
    enabled,
    queryFn: () => api<ClientBillingOverview>("/internal/billing"),
  });
}

/* -------------------------------------------------------------------------- */
/* Superadmin Platform Dashboard (`/internal/admin/*`)                         */
/* -------------------------------------------------------------------------- */

export function useAdminOverview(month: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin", "overview", month],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<AdminOverview>(withQuery("/internal/admin/overview", { month })),
  });
}

export function useAdminCompanyDetail(companyId: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin", "company", companyId],
    enabled: enabled && Boolean(companyId),
    queryFn: () =>
      api<AdminCompanyDetail>(`/internal/admin/companies/${companyId}`),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

export function useAdminCompanyMetrics(
  params: { companyId: string; from?: string; to?: string },
  enabled = true,
) {
  const api = useApi();
  const { companyId, from, to } = params;
  return useQuery({
    queryKey: ["metrics", "admin", companyId, from, to],
    enabled: enabled && Boolean(companyId),
    queryFn: () =>
      api<CompanyMetrics>(
        withQuery(`/internal/admin/companies/${companyId}/metrics`, {
          from,
          to,
        }),
      ),
  });
}

export function useUpdateAdminCompanyKapsoPlan(companyId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (kapsoPlan: KapsoPlan) =>
      api<{ kapsoPlan: KapsoPlan }>(
        `/internal/admin/companies/${companyId}/kapso-plan`,
        {
          method: "PUT",
          body: JSON.stringify({ kapsoPlan }),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin"] });
      void client.invalidateQueries({ queryKey: ["metrics"] });
      void client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}

export function useUpdateAdminCompanyBilling(companyId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (profile: Omit<CompanyBillingProfileDto, "configured">) =>
      api<{ billingProfile: CompanyBillingProfileDto }>(
        `/internal/admin/companies/${companyId}/billing`,
        {
          method: "PUT",
          body: JSON.stringify(profile),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin"] });
      void client.invalidateQueries({ queryKey: ["metrics"] });
      void client.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

export function useAdminUsers(
  filters: {
    search?: string;
    companyId?: string;
    status: "active" | "archived" | "all";
  },
  enabled = true,
) {
  const api = useApi();
  return useQuery({
    queryKey: [
      "admin",
      "users",
      filters.status,
      filters.companyId ?? "",
      filters.search ?? "",
    ],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<{ users: AdminUserRow[] }>(
        withQuery("/internal/admin/users", {
          search: filters.search?.trim() || undefined,
          companyId: filters.companyId || undefined,
          status: filters.status,
        }),
      ),
  });
}

/** Global operator mutations for `/admin/users` (where companyId varies per row). */
export function useAdminAddOperator() {
  return useOperatorMutation(
    (api, input: { companyId: string; email: string }) =>
      api<OperatorWrite>(`/internal/companies/${input.companyId}/operators`, {
        method: "POST",
        body: JSON.stringify({ email: input.email }),
      }),
  );
}

export function useAdminResendInvite() {
  return useOperatorMutation(
    (api, input: { companyId: string; operatorId: string }) =>
      api<OperatorWrite>(
        `/internal/companies/${input.companyId}/operators/${input.operatorId}/invite`,
        { method: "POST" },
      ),
  );
}

export function useAdminOperatorArchive() {
  return useOperatorMutation(
    (
      api,
      input: {
        companyId: string;
        operatorId: string;
        action: "archive" | "restore";
      },
    ) =>
      api<{ operator: Operator }>(
        `/internal/companies/${input.companyId}/operators/${input.operatorId}/${input.action}`,
        { method: "POST" },
      ),
  );
}

export function useAdminDeleteOperator() {
  return useOperatorMutation(
    (api, input: { companyId: string; operatorId: string }) =>
      api<{ authUser: AuthUserRemoval }>(
        `/internal/companies/${input.companyId}/operators/${input.operatorId}`,
        { method: "DELETE" },
      ),
  );
}

export function useAdminBilling(month: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin", "billing", month],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<AdminBillingMonthResponse>(
        withQuery("/internal/admin/billing", { month }),
      ),
  });
}

export function useCreateClientCharge() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateClientChargeInput) =>
      api<{ charge: ClientChargeDto }>("/internal/admin/billing/charges", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["billing"] });
      return client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

export function useUpdateClientCharge() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      chargeId,
      patch,
    }: {
      chargeId: string;
      patch: UpdateClientChargeInput;
    }) =>
      api<{ charge: ClientChargeDto }>(
        `/internal/admin/billing/charges/${chargeId}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["billing"] });
      return client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

export function useMarkCompanyPaid() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      companyId,
      ...body
    }: MarkCompanyPaidInput & { companyId: string }) =>
      api<{ charge: ClientChargeDto }>(
        `/internal/admin/billing/companies/${companyId}/mark-paid`,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["billing"] });
      return client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

export function useDeleteClientCharge() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (chargeId: string) =>
      api<void>(`/internal/admin/billing/charges/${chargeId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["billing"] });
      return client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

export function useAdminBillingSettings(enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin", "billing", "settings"],
    enabled,
    queryFn: () =>
      api<{ settings: PlatformBillingSettingsDto }>(
        "/internal/admin/billing/settings",
      ),
  });
}

export function useUpdateAdminBillingSettings() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdatePlatformBillingSettingsInput) =>
      api<{ settings: PlatformBillingSettingsDto }>(
        "/internal/admin/billing/settings",
        {
          method: "PUT",
          body: JSON.stringify(input),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: ["admin", "billing", "settings"],
      });
      void client.invalidateQueries({ queryKey: ["admin", "audit"] });
      void client.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

export function useAdminInvoices(
  filters: {
    companyId?: string;
    month?: string;
    status?: "issued" | "voided" | "all";
  } = {},
  enabled = true,
) {
  const api = useApi();
  return useQuery({
    queryKey: [
      "admin",
      "billing",
      "invoices",
      filters.companyId ?? "",
      filters.month ?? "",
      filters.status ?? "all",
    ],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<{ invoices: ClientInvoiceDto[] }>(
        withQuery("/internal/admin/billing/invoices", {
          companyId: filters.companyId || undefined,
          month: filters.month || undefined,
          status: filters.status || undefined,
        }),
      ),
  });
}

export function useCreateClientInvoice() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateClientInvoiceInput) =>
      api<{ invoice: ClientInvoiceDto }>("/internal/admin/billing/invoices", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["billing"] });
      return client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

export function useVoidClientInvoice() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      invoiceId,
      reason,
    }: {
      invoiceId: string;
      reason?: string | null;
    }) =>
      api<{ invoice: ClientInvoiceDto }>(
        `/internal/admin/billing/invoices/${invoiceId}/void`,
        {
          method: "POST",
          body: JSON.stringify(reason?.trim() ? { reason: reason.trim() } : {}),
        },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["billing"] });
      return client.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

export function useAdminCosts(month: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin", "costs", month],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<AdminCostsMonthResponse>(
        withQuery("/internal/admin/costs", { month }),
      ),
  });
}

export function useCreatePlatformCost() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlatformCostInput) =>
      api<{ cost: PlatformCostDto }>("/internal/admin/costs", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export function useUpdatePlatformCost() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      costId,
      patch,
    }: {
      costId: string;
      patch: UpdatePlatformCostInput;
    }) =>
      api<{ cost: PlatformCostDto }>(`/internal/admin/costs/${costId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export function useDeletePlatformCost() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (costId: string) =>
      api<void>(`/internal/admin/costs/${costId}`, {
        method: "DELETE",
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export function useAdminAudit(
  params: { companyId?: string; limit?: number },
  enabled = true,
) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin", "audit", params.companyId ?? "", params.limit ?? 50],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<{ entries: AdminAuditEntryDto[] }>(
        withQuery("/internal/admin/audit", {
          companyId: params.companyId || undefined,
          limit: params.limit ? String(params.limit) : undefined,
        }),
      ),
  });
}
