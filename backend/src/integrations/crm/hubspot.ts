import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import type { Crm, CrmLead } from "./crm.js";

const API = "https://api.hubapi.com";
/** HubSpot multi-line text properties hold up to 65,536 characters. */
export const HUBSPOT_TEXT_LIMIT = 65_000;

export class HubSpotError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type HubSpotOptions = {
  accessToken: string;
  /** Internal name of the long-text property. Empty: the contact is upserted without the summary. */
  transcriptProperty: string;
  fetchImpl?: typeof fetch;
};

type ContactResult = { id: string; properties: Record<string, string | null> };

/** Keeps the summary header and the most recent part of the transcript when it is too long. */
export function fitHubSpotText(
  text: string,
  limit = HUBSPOT_TEXT_LIMIT,
): string {
  if (text.length <= limit) return text;
  const marker = "\n[…conversación recortada…]\n";
  const head = text.slice(0, Math.floor(limit * 0.2));
  const tail = text.slice(text.length - (limit - head.length - marker.length));
  return `${head}${marker}${tail}`;
}

type SplitName = { firstName: string; lastName: string | null };

const DECORATIVE_CHAR =
  /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{S}|\uFE0E|\uFE0F|\u200D|\u20E3/gu;

function hasWordChar(token: string | undefined): boolean {
  return token !== undefined && /[\p{L}\p{N}]/u.test(token);
}

function trimSeparatorTokens(tokens: string[]): string[] {
  let start = 0;
  let end = tokens.length;
  while (start < end && !hasWordChar(tokens[start])) start += 1;
  while (end > start && !hasWordChar(tokens[end - 1])) end -= 1;
  return tokens.slice(start, end);
}

function tokenizeName(name: string | null | undefined): string[] {
  const cleaned = (name ?? "").replace(DECORATIVE_CHAR, " ");
  const tokens = trimSeparatorTokens(
    cleaned.trim().split(/\s+/).filter(Boolean),
  );
  if (!tokens.some((token) => /\p{L}/u.test(token))) return [];
  return tokens;
}

function joinTail(tokens: string[], start: number): string | null {
  const tail = trimSeparatorTokens(tokens.slice(start));
  return tail.length > 0 ? tail.join(" ") : null;
}

function splitLeadName(name: string | null | undefined): SplitName | null {
  const tokens = tokenizeName(name);
  const [first] = tokens;
  if (!first) return null;
  return {
    firstName: first,
    lastName: joinTail(tokens, 1),
  };
}

function foldToken(token: string): string {
  return token
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function backfillLastName(
  currentFirst: string,
  leadTokens: string[],
  placeholderName: boolean,
): string | null {
  if (leadTokens.length < 2) return null;
  if (!currentFirst || placeholderName) return joinTail(leadTokens, 1);
  const firstTokens = tokenizeName(currentFirst);
  const foldedFirst = firstTokens.map(foldToken);
  const foldedLead = leadTokens.map(foldToken);
  if (
    foldedFirst.length <= foldedLead.length &&
    foldedFirst.every((token, index) => foldedLead[index] === token)
  ) {
    return joinTail(leadTokens, firstTokens.length);
  }
  if (
    foldedLead.length < foldedFirst.length &&
    foldedLead.every((token, index) => foldedFirst[index] === token)
  ) {
    return null;
  }
  return firstTokens.length === 1 ? joinTail(leadTokens, 1) : null;
}

function handleOf(username: string | null | undefined): string | null {
  const clean = username?.trim().replace(/^@+/, "");
  return clean ? `@${clean}` : null;
}

function isPlaceholderFirstName(currentFirst: string, lead: CrmLead): boolean {
  if (!currentFirst) return false;
  if (!/\p{L}/u.test(currentFirst)) return true;
  const handle = handleOf(lead.username);
  return (
    currentFirst === handle ||
    (handle !== null && currentFirst === handle.slice(1)) ||
    currentFirst === lead.bsuid
  );
}

function hasBackfillableField(lead: CrmLead): boolean {
  return Boolean(lead.phone || splitLeadName(lead.name) || lead.email);
}

export function createHubSpotCrm(options: HubSpotOptions): Crm {
  const fetchImpl = options.fetchImpl ?? fetch;

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await fetchImpl(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await response.json().catch(() => ({}))) as T & {
      message?: string;
    };
    if (!response.ok)
      throw new HubSpotError(
        json.message ?? `HubSpot returned ${response.status}`,
        response.status,
      );
    return json;
  }

  async function findByPhone(phone: string): Promise<ContactResult | null> {
    const national = parsePhoneNumberFromString(phone)?.nationalNumber;
    const filterGroups = [
      { filters: [{ propertyName: "phone", operator: "EQ", value: phone }] },
      {
        filters: [
          { propertyName: "mobilephone", operator: "EQ", value: phone },
        ],
      },
      ...(national
        ? [
            {
              filters: [
                {
                  propertyName: "hs_searchable_calculated_phone_number",
                  operator: "EQ",
                  value: national,
                },
              ],
            },
          ]
        : []),
    ];
    const result = await request<{ results: ContactResult[] }>(
      "POST",
      "/crm/v3/objects/contacts/search",
      {
        filterGroups,
        properties: ["firstname", "lastname", "email", "phone"],
        limit: 1,
      },
    );
    return result.results[0] ?? null;
  }

  function summaryProperties(summary: string): Record<string, string> {
    return options.transcriptProperty
      ? { [options.transcriptProperty]: fitHubSpotText(summary) }
      : {};
  }

  async function fetchContactProperties(
    contactId: string,
  ): Promise<ContactResult["properties"] | null> {
    const contact = await request<ContactResult>(
      "GET",
      `/crm/v3/objects/contacts/${contactId}?properties=firstname,lastname,email,phone`,
    );
    return contact.properties ?? null;
  }

  async function update(
    contactId: string,
    lead: CrmLead,
    current: ContactResult["properties"] | null,
  ) {
    const properties: Record<string, string> = {
      ...summaryProperties(lead.summary),
    };
    if (current && !current.phone?.trim() && lead.phone) {
      properties.phone = lead.phone;
    }
    const leadTokens = tokenizeName(lead.name);
    const [firstLeadToken] = leadTokens;
    const currentFirst = current?.firstname?.trim() ?? "";
    const currentLast = current?.lastname?.trim() ?? "";
    const placeholderName = isPlaceholderFirstName(currentFirst, lead);
    if (current && (!currentFirst || placeholderName) && firstLeadToken) {
      properties.firstname = firstLeadToken;
    }
    const nextLastName =
      current && !currentLast
        ? backfillLastName(currentFirst, leadTokens, placeholderName)
        : null;
    if (nextLastName) {
      properties.lastname = nextLastName;
    }
    if (current && !current.email?.trim() && lead.email) {
      properties.email = lead.email;
    }
    if (Object.keys(properties).length > 0) {
      await request("PATCH", `/crm/v3/objects/contacts/${contactId}`, {
        properties,
      });
    }
    return { contactId };
  }

  return {
    kind: "hubspot",
    async upsertLead(lead) {
      if (lead.existingContactId) {
        const current = hasBackfillableField(lead)
          ? await fetchContactProperties(lead.existingContactId)
          : null;
        return update(lead.existingContactId, lead, current);
      }

      if (lead.phone) {
        const existing = await findByPhone(lead.phone);
        if (existing) return update(existing.id, lead, existing.properties);
      }

      const properties: Record<string, string> = {
        ...summaryProperties(lead.summary),
      };
      if (lead.phone) properties.phone = lead.phone;
      const parsedName = splitLeadName(lead.name);
      const first =
        parsedName?.firstName ??
        handleOf(lead.username) ??
        (!lead.phone && lead.bsuid ? lead.bsuid : null);
      if (first) properties.firstname = first;
      if (parsedName?.lastName) properties.lastname = parsedName.lastName;
      if (lead.email) properties.email = lead.email;
      try {
        const created = await request<{ id: string }>(
          "POST",
          "/crm/v3/objects/contacts",
          { properties },
        );
        return { contactId: created.id };
      } catch (error) {
        const existingId =
          error instanceof HubSpotError && error.status === 409
            ? /ID:\s*(\d+)/.exec(error.message)?.[1]
            : null;
        if (existingId) {
          const current = hasBackfillableField(lead)
            ? await fetchContactProperties(existingId)
            : null;
          return update(existingId, lead, current);
        }
        throw error;
      }
    },
  };
}
