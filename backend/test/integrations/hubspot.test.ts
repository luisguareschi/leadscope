import { describe, expect, it, vi } from "vitest";
import {
  createHubSpotCrm,
  fitHubSpotText,
} from "../../src/integrations/crm/hubspot.js";

type Call = {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
};

function fakeHubSpot(responses: Array<{ status?: number; json: unknown }>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        method: init?.method ?? "GET",
        path: String(url).replace("https://api.hubapi.com", ""),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const next = responses.shift() ?? { json: {} };
      return Response.json(next.json, { status: next.status ?? 200 });
    },
  );
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

const lead = {
  phone: "+59899111222",
  name: "Ana María",
  email: "ana@example.com",
  existingContactId: null,
  summary: "Resumen",
};

describe("HubSpot CRM", () => {
  it("creates the contact with the summary when the phone is new", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { results: [] } },
      { json: { id: "501" } },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    await expect(crm.upsertLead(lead)).resolves.toEqual({ contactId: "501" });
    expect(calls[0]?.path).toBe("/crm/v3/objects/contacts/search");
    expect(JSON.stringify(calls[0]?.body)).toContain('"value":"99111222"');
    expect(calls[1]).toEqual({
      method: "POST",
      path: "/crm/v3/objects/contacts",
      body: {
        properties: {
          phone: "+59899111222",
          firstname: "Ana",
          lastname: "María",
          email: "ana@example.com",
          leadscope_resumen: "Resumen",
        },
      },
    });
  });

  it("omits lastname when the lead name is a single word", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { results: [] } },
      { json: { id: "502" } },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    await expect(crm.upsertLead({ ...lead, name: "Andrés" })).resolves.toEqual({
      contactId: "502",
    });
    expect(calls[1]).toEqual({
      method: "POST",
      path: "/crm/v3/objects/contacts",
      body: {
        properties: {
          phone: "+59899111222",
          firstname: "Andrés",
          email: "ana@example.com",
          leadscope_resumen: "Resumen",
        },
      },
    });
  });

  it("updates the summary on the contact found by phone without overwriting its data", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      {
        json: {
          results: [
            {
              id: "77",
              properties: {
                firstname: "Ana",
                lastname: "Gómez",
                email: "otra@example.com",
                phone: "+598 99 111 222",
              },
            },
          ],
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    await expect(crm.upsertLead(lead)).resolves.toEqual({ contactId: "77" });
    expect(calls[1]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/77",
      body: { properties: { leadscope_resumen: "Resumen" } },
    });
  });

  it("backfills empty lastname on a phone-matched contact without duplicating a full name stored in firstname", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      {
        json: {
          results: [
            {
              id: "78",
              properties: {
                firstname: "Andrés",
                lastname: null,
                email: null,
                phone: "+59898744251",
              },
            },
          ],
        },
      },
      { json: {} },
      {
        json: {
          results: [
            {
              id: "79",
              properties: {
                firstname: "Andrés Legnani Lema",
                lastname: null,
                email: null,
                phone: "+59898744251",
              },
            },
          ],
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    const andres = {
      phone: "+59898744251",
      name: "Andrés Legnani Lema",
      email: null,
      existingContactId: null,
      summary: "Resumen",
    };

    await expect(crm.upsertLead(andres)).resolves.toEqual({ contactId: "78" });
    expect(calls[1]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/78",
      body: {
        properties: {
          lastname: "Legnani Lema",
          leadscope_resumen: "Resumen",
        },
      },
    });

    await expect(crm.upsertLead(andres)).resolves.toEqual({ contactId: "79" });
    expect(calls[3]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/79",
      body: { properties: { leadscope_resumen: "Resumen" } },
    });
  });

  it("goes straight to the contact id a form already gave without searching", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      {
        json: {
          id: "900",
          properties: {
            firstname: "Ana",
            lastname: "Pérez",
            email: "ana@example.com",
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    await crm.upsertLead({ ...lead, existingContactId: "900" });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      method: "GET",
      path: "/crm/v3/objects/contacts/900?properties=firstname,lastname,email,phone",
      body: undefined,
    });
    expect(calls[1]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/900",
      body: { properties: { leadscope_resumen: "Resumen" } },
    });
  });

  it("updates the existing contact HubSpot names when the email already exists", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { results: [] } },
      {
        status: 409,
        json: { message: "Contact already exists. Existing ID: 1234" },
      },
      {
        json: {
          id: "1234",
          properties: {
            firstname: "Ana",
            lastname: null,
            email: "ana@example.com",
            phone: null,
          },
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    await expect(crm.upsertLead(lead)).resolves.toEqual({ contactId: "1234" });
    expect(calls[2]).toEqual({
      method: "GET",
      path: "/crm/v3/objects/contacts/1234?properties=firstname,lastname,email,phone",
      body: undefined,
    });
    expect(calls[3]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/1234",
      body: {
        properties: {
          phone: "+59899111222",
          lastname: "María",
          leadscope_resumen: "Resumen",
        },
      },
    });
  });

  it("does not invent a property while the transcript property is not configured", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { results: [] } },
      { json: { id: "1" } },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "",
      fetchImpl,
    });
    await crm.upsertLead(lead);
    expect(calls[1]?.body).toEqual({
      properties: {
        phone: "+59899111222",
        firstname: "Ana",
        lastname: "María",
        email: "ana@example.com",
      },
    });
  });

  it("creates and updates a contact without a phone for a BSUID-only lead, and backfills phone/name later", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { id: "888" } },
      { json: {} },
      {
        json: {
          id: "888",
          properties: {
            firstname: "@n.c__17",
            lastname: null,
            email: null,
            phone: null,
          },
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    const bsuidLead = {
      phone: null,
      bsuid: "CO.1602439504987482",
      username: "n.c__17",
      name: "   ",
      email: null,
      existingContactId: null,
      summary: "Resumen BSUID",
    };
    await expect(crm.upsertLead(bsuidLead)).resolves.toEqual({
      contactId: "888",
    });
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/crm/v3/objects/contacts",
      body: {
        properties: {
          firstname: "@n.c__17",
          leadscope_resumen: "Resumen BSUID",
        },
      },
    });

    await expect(
      crm.upsertLead({
        ...bsuidLead,
        existingContactId: "888",
        summary: "Resumen actualizado",
      }),
    ).resolves.toEqual({ contactId: "888" });
    expect(calls[1]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/888",
      body: { properties: { leadscope_resumen: "Resumen actualizado" } },
    });

    await expect(
      crm.upsertLead({
        ...bsuidLead,
        phone: "+573001234567",
        name: "Nicolás Castro",
        existingContactId: "888",
        summary: "Resumen con teléfono",
      }),
    ).resolves.toEqual({ contactId: "888" });
    expect(calls[2]).toEqual({
      method: "GET",
      path: "/crm/v3/objects/contacts/888?properties=firstname,lastname,email,phone",
      body: undefined,
    });
    expect(calls[3]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/888",
      body: {
        properties: {
          phone: "+573001234567",
          firstname: "Nicolás",
          lastname: "Castro",
          leadscope_resumen: "Resumen con teléfono",
        },
      },
    });
  });

  it("splits multi-word names into firstname and lastname when creating and backfilling contacts", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { results: [] } },
      { json: { id: "601" } },
      {
        json: {
          id: "601",
          properties: {
            firstname: "Andrés",
            lastname: null,
            email: null,
            phone: "+59898744251",
          },
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });

    const andres = {
      phone: "+59898744251",
      name: "Andrés Legnani Lema",
      email: null,
      existingContactId: null,
      summary: "Resumen inicial",
    };

    await expect(crm.upsertLead(andres)).resolves.toEqual({ contactId: "601" });
    expect(calls[1]).toEqual({
      method: "POST",
      path: "/crm/v3/objects/contacts",
      body: {
        properties: {
          phone: "+59898744251",
          firstname: "Andrés",
          lastname: "Legnani Lema",
          leadscope_resumen: "Resumen inicial",
        },
      },
    });

    await expect(
      crm.upsertLead({
        ...andres,
        existingContactId: "601",
        summary: "Resumen actualizado",
      }),
    ).resolves.toEqual({ contactId: "601" });
    expect(calls[2]).toEqual({
      method: "GET",
      path: "/crm/v3/objects/contacts/601?properties=firstname,lastname,email,phone",
      body: undefined,
    });
    expect(calls[3]).toEqual({
      method: "PATCH",
      path: "/crm/v3/objects/contacts/601",
      body: {
        properties: {
          lastname: "Legnani Lema",
          leadscope_resumen: "Resumen actualizado",
        },
      },
    });
  });

  it("surfaces HubSpot errors on search and on existing-contact reads", async () => {
    const { fetchImpl } = fakeHubSpot([
      {
        status: 401,
        json: { message: "Authentication credentials not found" },
      },
      {
        status: 500,
        json: { message: "Temporary HubSpot outage" },
      },
      {
        status: 401,
        json: { message: "Invalid access token" },
      },
    ]);
    const crmWithSummary = createHubSpotCrm({
      accessToken: "bad",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });
    const crmWithoutSummary = createHubSpotCrm({
      accessToken: "bad",
      transcriptProperty: "",
      fetchImpl,
    });
    await expect(crmWithoutSummary.upsertLead(lead)).rejects.toThrow(
      "Authentication credentials not found",
    );
    await expect(
      crmWithSummary.upsertLead({ ...lead, existingContactId: "601" }),
    ).rejects.toThrow("Temporary HubSpot outage");
    await expect(
      crmWithoutSummary.upsertLead({ ...lead, existingContactId: "601" }),
    ).rejects.toThrow("Invalid access token");
  });

  it("normalizes irregular whitespace and omits name fields when blank", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      { json: { results: [] } },
      { json: { id: "610" } },
      { json: { results: [] } },
      { json: { id: "611" } },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });

    await crm.upsertLead({
      ...lead,
      name: " \t Andrés   Legnani\t Lema  ",
    });
    expect(calls[1]?.body).toEqual({
      properties: {
        phone: "+59899111222",
        firstname: "Andrés",
        lastname: "Legnani Lema",
        email: "ana@example.com",
        leadscope_resumen: "Resumen",
      },
    });

    await crm.upsertLead({ ...lead, name: "   " });
    expect(calls[3]?.body).toEqual({
      properties: {
        phone: "+59899111222",
        email: "ana@example.com",
        leadscope_resumen: "Resumen",
      },
    });
  });

  it("handles compound first names, partial surnames, and diacritics when backfilling lastname", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      {
        json: {
          id: "701",
          properties: {
            firstname: "Juan Carlos",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
      {
        json: {
          id: "702",
          properties: {
            firstname: "Andrés Legnani",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
      {
        json: {
          id: "703",
          properties: {
            firstname: "Andrés Legnani Lema",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
      {
        json: {
          id: "704",
          properties: {
            firstname: "Jose Perez",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "Juan Carlos Pérez",
      existingContactId: "701",
    });
    expect(calls[1]?.body).toEqual({
      properties: {
        lastname: "Pérez",
        leadscope_resumen: "Resumen",
      },
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "Andrés Legnani Lema",
      existingContactId: "702",
    });
    expect(calls[3]?.body).toEqual({
      properties: {
        lastname: "Lema",
        leadscope_resumen: "Resumen",
      },
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "Andrés Legnani",
      existingContactId: "703",
    });
    expect(calls[5]?.body).toEqual({
      properties: { leadscope_resumen: "Resumen" },
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "José Pérez",
      existingContactId: "704",
    });
    expect(calls[7]?.body).toEqual({
      properties: { leadscope_resumen: "Resumen" },
    });
  });

  it("ignores phone-number and symbol-only names and strips decorative emojis and edge separators", async () => {
    const cases: Array<{
      input: string;
      expected: { firstname?: string; lastname?: string };
    }> = [
      { input: "+598 92 036 066", expected: {} },
      { input: "099103923", expected: {} },
      { input: "☕", expected: {} },
      { input: "≧◠‿◠≦", expected: {} },
      { input: "Betsi 😆", expected: { firstname: "Betsi" } },
      { input: "Sonia ❤️", expected: { firstname: "Sonia" } },
      { input: "Marianela 🍀🍀🍀", expected: { firstname: "Marianela" } },
      { input: "Maria🥰", expected: { firstname: "Maria" } },
      { input: "✨Hanny✨", expected: { firstname: "Hanny" } },
      {
        input: "💙ANAMIN DANIELA💙",
        expected: { firstname: "ANAMIN", lastname: "DANIELA" },
      },
      {
        input: "Álvaro Ortiz Márquez∴",
        expected: { firstname: "Álvaro", lastname: "Ortiz Márquez" },
      },
      {
        input: "Luciana - PROP",
        expected: { firstname: "Luciana", lastname: "PROP" },
      },
      {
        input: "Andres Symonds - PROP -",
        expected: { firstname: "Andres", lastname: "Symonds - PROP" },
      },
      { input: "C.", expected: { firstname: "C." } },
      {
        input: "O'Connor Jean-Luc",
        expected: { firstname: "O'Connor", lastname: "Jean-Luc" },
      },
    ];

    const responses = cases.flatMap((_, index) => [
      { json: { results: [] } },
      { json: { id: String(800 + index) } },
    ]);
    const { calls, fetchImpl } = fakeHubSpot(responses);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });

    for (const [index, entry] of cases.entries()) {
      await crm.upsertLead({
        ...lead,
        email: null,
        name: entry.input,
      });
      expect(calls[index * 2 + 1]?.body).toEqual({
        properties: {
          phone: "+59899111222",
          ...entry.expected,
          leadscope_resumen: "Resumen",
        },
      });
    }
  });

  it("replaces symbol or phone-only HubSpot firstnames once a real name is known and cleans separator backfills", async () => {
    const { calls, fetchImpl } = fakeHubSpot([
      {
        json: {
          id: "850",
          properties: {
            firstname: "☕",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
      {
        json: {
          id: "851",
          properties: {
            firstname: "+598",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
      {
        json: {
          id: "852",
          properties: {
            firstname: "💙ANAMIN",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
      {
        json: {
          id: "853",
          properties: {
            firstname: "Luciana",
            lastname: null,
            email: null,
            phone: "+59899111222",
          },
        },
      },
      { json: {} },
    ]);
    const crm = createHubSpotCrm({
      accessToken: "pat",
      transcriptProperty: "leadscope_resumen",
      fetchImpl,
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "Carlos Pérez",
      existingContactId: "850",
    });
    expect(calls[1]?.body).toEqual({
      properties: {
        firstname: "Carlos",
        lastname: "Pérez",
        leadscope_resumen: "Resumen",
      },
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "Ventas Altamira",
      existingContactId: "851",
    });
    expect(calls[3]?.body).toEqual({
      properties: {
        firstname: "Ventas",
        lastname: "Altamira",
        leadscope_resumen: "Resumen",
      },
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "💙ANAMIN DANIELA💙",
      existingContactId: "852",
    });
    expect(calls[5]?.body).toEqual({
      properties: {
        lastname: "DANIELA",
        leadscope_resumen: "Resumen",
      },
    });

    await crm.upsertLead({
      ...lead,
      email: null,
      name: "Luciana - PROP",
      existingContactId: "853",
    });
    expect(calls[7]?.body).toEqual({
      properties: {
        lastname: "PROP",
        leadscope_resumen: "Resumen",
      },
    });
  });
});

describe("fitHubSpotText", () => {
  it("keeps the header and the latest part of a long transcript", () => {
    const text = `HEADER\n${"x".repeat(1000)}\nLAST LINE`;
    const fitted = fitHubSpotText(text, 200);
    expect(fitted.length).toBeLessThanOrEqual(200);
    expect(fitted.startsWith("HEADER")).toBe(true);
    expect(fitted.endsWith("LAST LINE")).toBe(true);
  });
});
