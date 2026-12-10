import { describe, expect, it } from "vitest";
import { parseCompanyConfig } from "../../src/companies/company-config.js";
import { ADVISOR_LABEL, buildChatTurns } from "../../src/engine/history.js";
import { CALL_NOW_TIME } from "../../src/engine/turn.js";
import {
  buildPlatformRules,
  buildSystemPrompt,
  buildTurnContext,
  documentPath,
  formatKnowledge,
  formatSendableFiles,
  nextStepFor,
} from "../../src/engine/prompt.js";
import {
  folderPath,
  isSameOrInside,
  knowledgeDocuments,
  sendableKnowledgeFiles,
} from "../../src/engine/knowledge-tree.js";
import { baseConfig } from "../support/harness.js";

const config = parseCompanyConfig({
  ...baseConfig,
  businessHours: "lunes a viernes de 9 a 18",
});
const COMPANY = "Constructora Test";
const empty = {
  collected: {},
  summary: null,
  callTime: null,
};

describe("buildSystemPrompt", () => {
  it("puts the company's items, forbidden topics, and every document in the prompt", () => {
    const prompt = buildSystemPrompt({
      config,
      companyName: COMPANY,
      instructions: "",
      documents: [
        {
          name: "precios.xlsx",
          folders: [],
          updatedAt: new Date("2026-10-01"),
          text: "Torre Sur desde USD 150.000",
        },
        {
          name: 'faq "v2".md',
          folders: [],
          updatedAt: new Date("2026-10-05"),
          text: "Entrega: 2027",
        },
      ],
    });
    expect(prompt).toContain(
      "   - Presupuesto [budget] (required): Con qué presupuesto cuenta.",
    );
    expect(prompt).toContain("not a script");
    expect(prompt).toContain(
      "Never ask for something the lead already told you",
    );
    expect(prompt).toContain("- Rentabilidad futura");
    expect(prompt).toContain(
      '<document path="precios.xlsx" updated="2026-10-01">\nTorre Sur desde USD 150.000\n</document>',
    );
    expect(prompt).toContain('path="faq &quot;v2&quot;.md"');
    expect(prompt).not.toContain("Documents are grouped by folder");
    expect(prompt).not.toContain("<company_instructions>");
  });

  it("puts the platform rules first, then the company instructions, then knowledge", () => {
    const prompt = buildSystemPrompt({
      config,
      companyName: COMPANY,
      instructions: "  Mencioná siempre la Torre Sur.  ",
      documents: [],
    });
    const rules = buildPlatformRules(config, COMPANY);
    expect(prompt.startsWith(rules)).toBe(true);
    expect(prompt).toContain(
      "<company_instructions>\nMencioná siempre la Torre Sur.\n</company_instructions>",
    );
    expect(prompt).toContain("the rules above always win");
    expect(prompt.indexOf("<company_instructions>")).toBeLessThan(
      prompt.indexOf("<knowledge>\n"),
    );
  });

  it("states the rules the engine depends on, with the company's own fixed lines", () => {
    const rules = buildPlatformRules(config, COMPANY);
    expect(rules).toContain("Always call the submit_turn tool exactly once.");
    expect(rules).toContain(
      "Once every required item is confirmed and the lead fits what Constructora Test offers",
    );
    expect(rules).toContain(
      "The lead goes to an advisor only after every required item is known, or right away when they want to talk to a person now (callNow).",
    );
    expect(rules).toContain("set callNow to true");
    expect(rules).toContain("Never make up a phone number.");
    expect(rules).toContain(
      'The lead receives "Un asesor te va a responder eso."',
    );
    expect(rules).toContain("within 24 hours of the lead's last message");
    expect(rules).toContain("set forbiddenTopic to that topic");
    expect(rules).toContain("- summary: 2 to 5 short bullets");
    expect(rules).toContain("confirmed, unambiguous values");
    expect(rules).toContain("never store provisional notes or placeholders");
    expect(rules).toContain(
      '"qualified" as soon as every required item is confirmed and the lead fits what Constructora Test offers',
    );
    expect(rules).toContain(
      'when setting intent to "disqualified" or "not_interested", close politely and never offer, suggest, or promise advisor contact or ask for a contact time',
    );
    expect(rules).toContain("in which case set callNow to true instead");
    expect(rules).toContain(
      "when the lead fits what Constructora Test offers, add that an advisor can confirm it",
    );
    expect(rules).not.toContain("Optional items");
    expect(rules).not.toMatch(/real-estate|real estate/i);
  });

  it("says so when there are no documents", () => {
    expect(formatKnowledge([])).toContain("No documents uploaded yet");
  });
});

describe("knowledge in folders", () => {
  const day = new Date("2026-10-01");
  const folders = [
    { id: "f-proyectos", parentId: null, name: "Proyectos" },
    { id: "f-tres", parentId: "f-proyectos", name: "Tres Cruces" },
    { id: "f-pocitos", parentId: "f-proyectos", name: "Pocitos" },
    { id: "f-torre10", parentId: null, name: "Torre 10" },
    { id: "f-torre2", parentId: null, name: "Torre 2" },
    { id: "f-ventas", parentId: null, name: "ventas" },
  ];
  const file = (id: string, folderId: string | null, name: string) => ({
    id,
    folderId,
    name,
    updatedAt: day,
    text: `texto de ${name}`,
  });
  const files = [
    file("1", "f-tres", "Precios.xlsx"),
    file("2", null, "faq.md"),
    file("3", "f-proyectos", "General.pdf"),
    file("4", "f-pocitos", "Precios.xlsx"),
    file("5", null, "Acerca.txt"),
    file("6", "f-tres", "Amenities.docx"),
    file("7", "f-torre10", "a.txt"),
    file("8", "f-torre2", "b.txt"),
    file("9", "f-ventas", "c.txt"),
  ];

  it("lists files depth-first, each folder's files before its subfolders, by name", () => {
    const documents = knowledgeDocuments(folders, files);
    expect(documents.map(documentPath)).toEqual([
      "Acerca.txt",
      "faq.md",
      "Proyectos / General.pdf",
      "Proyectos / Pocitos / Precios.xlsx",
      "Proyectos / Tres Cruces / Amenities.docx",
      "Proyectos / Tres Cruces / Precios.xlsx",
      "Torre 2 / b.txt",
      "Torre 10 / a.txt",
      "ventas / c.txt",
    ]);
    // Same input in another order: the cached prompt must not change.
    expect(
      knowledgeDocuments([...folders].reverse(), [...files].reverse()),
    ).toEqual(documents);
  });

  it("heads each document with its folder path in the prompt", () => {
    const knowledge = formatKnowledge(knowledgeDocuments(folders, files));
    expect(knowledge).toContain("Documents are grouped by folder.");
    expect(knowledge).toContain(
      '<document path="Proyectos / Tres Cruces / Precios.xlsx" updated="2026-10-01">\ntexto de Precios.xlsx\n</document>',
    );
    expect(
      knowledge.indexOf('path="Proyectos / Pocitos / Precios.xlsx"'),
    ).toBeLessThan(
      knowledge.indexOf('path="Proyectos / Tres Cruces / Amenities.docx"'),
    );
  });

  it("knows which folders are inside which, and stops on a broken chain", () => {
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    expect(folderPath(byId, "f-tres")).toEqual(["Proyectos", "Tres Cruces"]);
    expect(folderPath(byId, null)).toEqual([]);
    expect(isSameOrInside(byId, "f-proyectos", "f-tres")).toBe(true);
    expect(isSameOrInside(byId, "f-proyectos", "f-proyectos")).toBe(true);
    expect(isSameOrInside(byId, "f-tres", "f-proyectos")).toBe(false);
    expect(isSameOrInside(byId, "f-tres", null)).toBe(false);
    const loop = new Map([
      ["a", { id: "a", parentId: "b", name: "A" }],
      ["b", { id: "b", parentId: "a", name: "B" }],
    ]);
    expect(isSameOrInside(loop, "c", "a")).toBe(false);
    expect(folderPath(loop, "a")).toEqual(["B", "A"]);
  });
});

describe("file descriptions and document priority", () => {
  const day = new Date("2026-11-02");

  it("puts a file's description on its <document> tag, escaped, and omits it when empty", () => {
    const knowledge = formatKnowledge([
      {
        name: "Disponibilidad.xlsx",
        folders: [],
        updatedAt: day,
        text: "Unidad 101: USD 150.000",
        description: '  Lista oficial de "precios" & stock <vigente>  ',
      },
      {
        name: "Brochure.pdf",
        folders: [],
        updatedAt: new Date("2026-11-26"),
        text: "Desde USD 140.000",
        description: "   ",
      },
      {
        name: "faq.md",
        folders: [],
        updatedAt: day,
        text: "Entrega: 2027",
        description: null,
      },
    ]);
    expect(knowledge).toContain(
      '<document path="Disponibilidad.xlsx" updated="2026-11-02" description="Lista oficial de &quot;precios&quot; &amp; stock &lt;vigente>">\nUnidad 101: USD 150.000\n</document>',
    );
    expect(knowledge).toContain(
      '<document path="Brochure.pdf" updated="2026-11-26">\nDesde USD 140.000\n</document>',
    );
    expect(knowledge).toContain(
      '<document path="faq.md" updated="2026-11-02">\nEntrega: 2027\n</document>',
    );
  });

  it("forwards each file's trimmed description, or null", () => {
    const documents = knowledgeDocuments(
      [],
      [
        {
          id: "1",
          folderId: null,
          name: "a.txt",
          updatedAt: day,
          text: "a",
          description: "  Precios oficiales  ",
        },
        {
          id: "2",
          folderId: null,
          name: "b.txt",
          updatedAt: day,
          text: "b",
          description: "  ",
        },
        { id: "3", folderId: null, name: "c.txt", updatedAt: day, text: "c" },
      ],
    );
    expect(documents.map((doc) => doc.description)).toEqual([
      "Precios oficiales",
      null,
      null,
    ]);
  });

  it("excludes files with includeInPrompt=false from knowledgeDocuments while keeping them in sendableKnowledgeFiles", () => {
    const folders = [{ id: "f1", parentId: null, name: "Proyectos" }];
    const files = [
      {
        id: "doc-in-prompt",
        folderId: "f1",
        name: "Precios.xlsx",
        format: "xlsx",
        visibility: "internal" as const,
        includeInPrompt: true,
        storagePath: "c/precios.xlsx",
        updatedAt: day,
        text: "Apto 101: USD 150.000",
      },
      {
        id: "brochure-attach-only",
        folderId: "f1",
        name: "Brochure.pdf",
        format: "pdf",
        visibility: "public" as const,
        includeInPrompt: false,
        storagePath: "c/brochure.pdf",
        description: "Brochure comercial del proyecto",
        updatedAt: day,
        text: "Texto largo de brochure que no debe entrar al prompt",
      },
      {
        id: "brochure-in-prompt",
        folderId: null,
        name: "Resumen.pdf",
        format: "pdf",
        visibility: "public" as const,
        includeInPrompt: true,
        storagePath: "c/resumen.pdf",
        updatedAt: day,
        text: "Resumen comercial",
      },
    ];

    const docs = knowledgeDocuments(folders, files);
    expect(docs.map(documentPath)).toEqual([
      "Resumen.pdf",
      "Proyectos / Precios.xlsx",
    ]);

    const sendable = sendableKnowledgeFiles(folders, files);
    expect(sendable).toEqual([
      {
        id: "brochure-in-prompt",
        path: "Resumen.pdf",
        format: "pdf",
        description: null,
      },
      {
        id: "brochure-attach-only",
        path: "Proyectos / Brochure.pdf",
        format: "pdf",
        description: "Brochure comercial del proyecto",
      },
    ]);
  });

  it("only restricts attachments to public files, not the use of facts from <knowledge>", () => {
    const section = formatSendableFiles([
      {
        id: "file-1",
        path: "Brochure.pdf",
        format: "pdf",
        description: null,
      },
    ]);
    expect(section).toContain(
      "Only the files listed below may be sent to the lead as file attachments.",
    );
    expect(section).toContain("Never attach internal documents");
    expect(section).toContain(
      "you may and should use the facts, prices, and availability from <knowledge> to answer the lead's questions",
    );
    expect(section).not.toContain("Never share or mention internal");
  });

  it("tells the model a file goes out this turn, before a closing question", () => {
    const section = formatSendableFiles([
      { id: "file-1", path: "Brochure.pdf", format: "pdf", description: null },
    ]);
    expect(section).toContain(
      "Every file in sendFileIds is sent automatically in this same turn",
    );
    expect(section).toContain("never as an offer to send it later");
    expect(section).toContain(
      "put that question alone in the last item of replies, so the file arrives before it",
    );
  });

  it("lets specific price or availability lists override newer general brochures", () => {
    const rules = buildPlatformRules(config, COMPANY);
    expect(rules).toContain(
      "specific price, inventory, or availability lists override general brochures or overviews even when a brochure was uploaded more recently",
    );
    expect(rules).toContain(
      "between documents of the same kind, trust the most recently updated one",
    );
    expect(rules).toContain(
      "Follow any file description attributes on <document> tags.",
    );
    expect(rules).not.toContain(
      "- If documents disagree, trust the most recently updated one.",
    );
    expect(rules).not.toMatch(/real-estate|real estate/i);
  });
});

describe("the assistant's name and the company's name", () => {
  const almira = parseCompanyConfig({ ...baseConfig, assistantName: "Almira" });
  const unnamed = parseCompanyConfig({ ...baseConfig, assistantName: "" });
  const firstMessage = {
    state: "greeting" as const,
    ...empty,
    name: null,
    source: "whatsapp" as const,
  };

  it("introduces the assistant by its own name, as the assistant of the company", () => {
    const rules = buildPlatformRules(almira, "Altamira");
    expect(
      rules.startsWith(
        "You are Almira, the WhatsApp virtual assistant of Altamira. You chat on WhatsApp with people who contacted Altamira.",
      ),
    ).toBe(true);
    expect(rules).not.toMatch(/real-estate|real estate/i);
    expect(rules).toContain(
      '"Almira" is your name; "Altamira" is the company you work for. Never call yourself Altamira, and never call the company Almira.',
    );
    expect(rules).toContain(
      "1. Greet new leads and introduce yourself as Almira, the virtual assistant of Altamira.",
    );
    expect(rules).toContain("Speak on behalf of Altamira.");
    expect(rules).toContain(
      "If the instructions from Altamira give a phone number",
    );
    expect(rules).toContain("a person from Altamira has dealt with it");
    expect(rules).toContain("only a person from Altamira can answer");
    expect(rules).not.toMatch(/of Almira|from Almira|as Almira\./);
  });

  it("uses the company's name for the company in the instructions header and every turn step", () => {
    const prompt = buildSystemPrompt({
      config: almira,
      companyName: "Altamira",
      instructions: "Vendemos en Pocitos.",
      documents: [],
    });
    expect(prompt).toContain(
      "# Instructions from Altamira\nAltamira wrote the instructions below.",
    );
    expect(
      buildTurnContext(firstMessage, almira, "Altamira", new Date()),
    ).toContain(
      "Greet them, introduce yourself as Almira, the virtual assistant of Altamira, briefly answer",
    );
    expect(
      nextStepFor(
        { state: "answer", stage: "contacted", collected: {}, callTime: null },
        almira,
        "Altamira",
      ),
    ).toContain("An advisor from Altamira already contacted this lead.");
    expect(
      nextStepFor(
        {
          state: "answer",
          stage: "to_contact",
          collected: {},
          callTime: CALL_NOW_TIME,
        },
        almira,
        "Altamira",
      ),
    ).toContain("offer the phone number from the instructions of Altamira");
  });

  it("with no assistant name, presents itself only as the company's assistant and invents none", () => {
    const rules = buildPlatformRules(unnamed, "Altamira");
    expect(
      rules.startsWith("You are the WhatsApp virtual assistant of Altamira."),
    ).toBe(true);
    expect(rules).toContain(
      "You have no personal name: introduce yourself only as the virtual assistant of Altamira, and never make up a name.",
    );
    expect(rules).toContain(
      "introduce yourself as the virtual assistant of Altamira.",
    );
    expect(rules).not.toContain("is your name");
    expect(
      buildTurnContext(firstMessage, unnamed, "Altamira", new Date()),
    ).toContain(
      "introduce yourself as the virtual assistant of Altamira, briefly answer",
    );
  });

  it("follows a rename of either one without touching the other", () => {
    const renamed = buildPlatformRules(almira, "Altamira Uruguay");
    expect(renamed).toContain(
      "You are Almira, the WhatsApp virtual assistant of Altamira Uruguay.",
    );
    const other = buildPlatformRules(
      parseCompanyConfig({ ...baseConfig, assistantName: "Lola" }),
      "Altamira",
    );
    expect(other).toContain(
      "You are Lola, the WhatsApp virtual assistant of Altamira.",
    );
    expect(other).not.toContain("Almira");
  });
});

describe("turn context", () => {
  const now = new Date("2026-10-10T19:00:00Z");

  it("tells the model what is known, the summary so far, and what is still missing", () => {
    const context = buildTurnContext(
      {
        state: "qualify",
        ...empty,
        collected: { interest: "2 dormitorios" },
        summary: "- Busca 2 dormitorios.",
        name: "Ana",
        source: "whatsapp",
      },
      config,
      COMPANY,
      now,
    );
    expect(context).toContain("- Interés [interest]: 2 dormitorios");
    expect(context).toContain("- Presupuesto [budget]: (unknown)");
    expect(context).toContain("Summary so far:\n- Busca 2 dormitorios.");
    expect(context).toContain(
      "ask naturally about one thing still missing: Presupuesto [budget], Conoce los proyectos [knowsProjects] (required)",
    );
    expect(context).toContain("lunes a viernes de 9 a 18");
    expect(context).toContain("America/Montevideo");
  });

  it("mentions the form welcome for form leads", () => {
    const context = buildTurnContext(
      { state: "qualify", ...empty, name: null, source: "form" },
      config,
      COMPANY,
      now,
    );
    expect(context).toContain("already received a welcome message");
  });

  it("asks for a call time once every required item is known, mentioning optional ones still open", () => {
    const withOptional = parseCompanyConfig({
      ...baseConfig,
      collect: [
        ...baseConfig.collect,
        {
          key: "zone",
          name: "Zona",
          description: "Barrio que prefiere.",
          required: false,
        },
      ],
    });
    const step = nextStepFor(
      {
        state: "handoff",
        collected: { interest: "a", budget: "b", knowsProjects: "Sí" },
        callTime: null,
      },
      withOptional,
      COMPANY,
    );
    expect(step).toContain("ask when or how an advisor can contact them");
    expect(step).toContain("Still missing, optional: Zona [zone] (optional)");
    expect(buildPlatformRules(withOptional, COMPANY)).toContain(
      "Optional items are nice to have",
    );
    expect(buildPlatformRules(withOptional, COMPANY)).toContain(
      "   - Zona [zone] (optional): Barrio que prefiere.",
    );
  });

  it("does not re-qualify a lead already handed off", () => {
    const step = nextStepFor(
      {
        state: "handoff",
        collected: { interest: "a", budget: "b", knowsProjects: "Sí" },
        callTime: "mañana",
      },
      config,
      COMPANY,
    );
    expect(step).toContain(
      "already with an advisor (preferred contact: mañana)",
    );
  });

  it("handles a WhatsApp/message preference naturally once in Por contactar", () => {
    const step = nextStepFor(
      {
        state: "answer",
        stage: "to_contact",
        collected: { interest: "2 dormitorios" },
        callTime: "Por mensaje / WhatsApp",
      },
      config,
      COMPANY,
    );
    expect(step).toContain(
      "already with an advisor (preferred contact: Por mensaje / WhatsApp)",
    );
    expect(step).not.toContain("who will call");
  });

  it("guides all-optional companies without pushing for a call time prematurely", () => {
    const allOptional = parseCompanyConfig({
      ...baseConfig,
      collect: baseConfig.collect.map((item) => ({ ...item, required: false })),
    });
    const rules = buildPlatformRules(allOptional, COMPANY);
    expect(rules).toContain(
      "None of the items above are required to reach an advisor.",
    );
    expect(rules).toContain(
      'whenever your reply tells the lead that an advisor will call, write, or contact them (outside needsHuman or forbiddenTopic), you must set intent to "qualified" or callNow to true',
    );
    expect(rules).toContain(
      'Do not set "qualified" on a greeting, a general question',
    );

    const step = nextStepFor(
      {
        state: "qualify",
        stage: "qualifying",
        collected: { interest: "2 dormitorios" },
        callTime: null,
      },
      allOptional,
      COMPANY,
    );
    expect(step).toContain("all items are optional");
    expect(step).toContain('set intent to "qualified"');
    expect(step).not.toContain("Every required item is known");
  });

  it("after the handoff asks only for a call time, never for a required item added since", () => {
    const withZone = parseCompanyConfig({
      ...baseConfig,
      collect: [
        ...baseConfig.collect,
        {
          key: "zone",
          name: "Zona",
          description: "Barrio que prefiere.",
          required: true,
        },
      ],
    });
    const known = { interest: "a", budget: "b", knowsProjects: "Sí" };
    const scheduling = nextStepFor(
      {
        state: "qualify",
        stage: "to_contact",
        collected: known,
        callTime: null,
      },
      withZone,
      COMPANY,
    );
    expect(scheduling).toContain("ask when or how an advisor can contact them");
    expect(scheduling).not.toContain("Zona");

    const scheduled = nextStepFor(
      {
        state: "answer",
        stage: "to_contact",
        collected: known,
        callTime: "hoy",
      },
      withZone,
      COMPANY,
    );
    expect(scheduled).toContain(
      "remind them that an advisor will contact them",
    );
    expect(scheduled).not.toContain("Zona");
  });

  it("once contacted, answers questions and asks for nothing", () => {
    const step = nextStepFor(
      { state: "qualify", stage: "contacted", collected: {}, callTime: null },
      config,
      COMPANY,
    );
    expect(step).toContain("already contacted this lead");
    expect(step).toContain("Do not ask for anything");
    expect(step).not.toContain("still missing");
  });

  it("does not qualify a lead a person marked Sin interés, but still asks one the bot closed", () => {
    const byPerson = nextStepFor(
      {
        state: "closed",
        stage: "not_interested",
        stageChangedByEmail: "vicky@altamira.uy",
        collected: {},
        callTime: null,
      },
      config,
      COMPANY,
    );
    expect(byPerson).toContain(
      "Someone from Constructora Test marked this lead as not interested",
    );
    expect(byPerson).toContain("Do not ask for anything");
    expect(byPerson).toContain("set callNow");
    expect(byPerson).not.toContain("still missing");

    const byBot = nextStepFor(
      {
        state: "closed",
        stage: "not_interested",
        stageChangedByEmail: null,
        collected: {},
        callTime: null,
      },
      config,
      COMPANY,
    );
    expect(byBot).toContain("one thing still missing");
  });

  it("asks for the missing required items again after a person moves the lead back to Calificando", () => {
    const step = nextStepFor(
      {
        state: "qualify",
        stage: "qualifying",
        stageChangedByEmail: "vicky@altamira.uy",
        collected: { interest: "2 dormitorios" },
        callTime: "mañana",
      },
      config,
      COMPANY,
    );
    expect(step).toContain("ask naturally about one thing still missing");
    expect(step).toContain("Presupuesto [budget]");
  });

  it("includes sendable public files in the system prompt only when present", () => {
    const withoutFiles = buildSystemPrompt({
      config,
      companyName: COMPANY,
      instructions: "",
      documents: [],
      sendableFiles: [],
    });
    expect(withoutFiles).not.toContain("<sendable_files>");

    const withFiles = buildSystemPrompt({
      config,
      companyName: COMPANY,
      instructions: "",
      documents: [],
      sendableFiles: [
        {
          id: "file-1",
          path: "Proyectos / Brochure.pdf",
          format: "pdf",
          description: "Folleto comercial",
        },
      ],
    });
    expect(withFiles).toContain("<sendable_files>");
    expect(withFiles).toContain(
      '<file id="file-1" path="Proyectos / Brochure.pdf" format="pdf" description="Folleto comercial" />',
    );
  });

  it("adds follow-up instructions in turn context when followUpHours is set", () => {
    const context = buildTurnContext(
      {
        state: "qualify",
        stage: "qualifying",
        ...empty,
        name: "Ana",
        source: "whatsapp",
      },
      config,
      COMPANY,
      now,
      { followUpHours: 4 },
    );
    expect(context).toContain("has not replied for about 4 hour(s)");
    expect(context).toContain("brief, warm, low-pressure message");
  });

  it("handles disqualified, no_response, and custom stages in nextStepFor", () => {
    expect(
      nextStepFor(
        {
          state: "closed",
          stage: "disqualified",
          stageChangedByEmail: "vicky@altamira.uy",
          collected: {},
          callTime: null,
        },
        config,
        COMPANY,
      ),
    ).toContain("marked this lead as disqualified");

    expect(
      nextStepFor(
        {
          state: "qualify",
          stage: "no_response",
          collected: {},
          callTime: null,
        },
        config,
        COMPANY,
      ),
    ).toContain("one thing still missing");

    expect(
      nextStepFor(
        {
          state: "answer",
          stage: "visit_scheduled",
          collected: {},
          callTime: null,
        },
        config,
        COMPANY,
      ),
    ).toContain("already being handled by the sales team");
  });

  it("guides fit clarification without printing null when stage=qualify and all required items are already stored", () => {
    const allFilled = nextStepFor(
      {
        state: "qualify",
        stage: "qualifying",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
        callTime: null,
      },
      config,
      COMPANY,
    );
    expect(allFilled).not.toContain("null");
    expect(allFilled).toContain("Every required item is already recorded");
    expect(allFilled).toContain('set intent to "qualified"');
    expect(allFilled).toContain('set intent to "disqualified"');

    const withOptional = parseCompanyConfig({
      ...baseConfig,
      collect: [
        ...baseConfig.collect,
        {
          key: "zone",
          name: "Zona",
          description: "Barrio preferido.",
          required: false,
        },
      ],
    });
    const onlyOptionalOpen = nextStepFor(
      {
        state: "qualify",
        stage: "qualifying",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
        callTime: null,
      },
      withOptional,
      COMPANY,
    );
    expect(onlyOptionalOpen).not.toContain("null");
    expect(onlyOptionalOpen).toContain(
      "Optional items still open: Zona [zone] (optional)",
    );
    expect(onlyOptionalOpen).toContain('set intent to "qualified"');
    expect(onlyOptionalOpen).toContain('set intent to "disqualified"');

    const silentAllFilled = nextStepFor(
      {
        state: "closed",
        stage: "no_response",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
        callTime: null,
      },
      config,
      COMPANY,
    );
    expect(silentAllFilled).not.toContain("null");
    expect(silentAllFilled).toContain(
      "Every required item is already recorded",
    );
    expect(silentAllFilled).toContain('set intent to "qualified"');
    expect(silentAllFilled).toContain('set intent to "disqualified"');

    const withNotedCallTime = nextStepFor(
      {
        state: "qualify",
        stage: "qualifying",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
        callTime: "Por WhatsApp",
      },
      config,
      COMPANY,
    );
    expect(withNotedCallTime).toContain(
      "preferred contact already noted: Por WhatsApp",
    );
    expect(withNotedCallTime).not.toContain("already with an advisor");
    expect(withNotedCallTime).not.toContain(
      "ask when or how an advisor can contact them",
    );
  });

  it("never prompts a bot-closed disqualified or not_interested lead with required items stored to schedule a call or claims they are with an advisor", () => {
    const filled = {
      interest: "2 dormitorios",
      budget: "USD 15.000",
      knowsProjects: "No",
    };

    const botDisqualified = nextStepFor(
      {
        state: "closed",
        stage: "disqualified",
        stageChangedByEmail: null,
        collected: filled,
        callTime: null,
      },
      config,
      COMPANY,
    );
    expect(botDisqualified).toContain("previously marked as disqualified");
    expect(botDisqualified).not.toContain("already with an advisor");
    expect(botDisqualified).not.toContain("ask about when or how an advisor");

    const botDisqualifiedWithCallTime = nextStepFor(
      {
        state: "closed",
        stage: "disqualified",
        stageChangedByEmail: null,
        collected: filled,
        callTime: "Por WhatsApp",
      },
      config,
      COMPANY,
    );
    expect(botDisqualifiedWithCallTime).toContain(
      "previously marked as disqualified",
    );
    expect(botDisqualifiedWithCallTime).not.toContain(
      "already with an advisor",
    );

    const botNotInterestedWithCallTime = nextStepFor(
      {
        state: "closed",
        stage: "not_interested",
        stageChangedByEmail: null,
        collected: filled,
        callTime: "Por WhatsApp",
      },
      config,
      COMPANY,
    );
    expect(botNotInterestedWithCallTime).toContain("not interested");
    expect(botNotInterestedWithCallTime).not.toContain(
      "already with an advisor",
    );
    expect(botNotInterestedWithCallTime).not.toContain(
      "ask when or how an advisor can contact them",
    );
  });
});

describe("buildChatTurns", () => {
  it("joins consecutive messages from the same side and keeps the lead first", () => {
    const turns = buildChatTurns(
      [
        {
          direction: "outbound",
          type: "template",
          body: "¡Hola! Gracias por escribirnos.",
        },
        { direction: "inbound", type: "text", body: "Hola" },
        { direction: "inbound", type: "text", body: "Busco 2 dormitorios" },
        { direction: "inbound", type: "audio", body: "" },
        { direction: "inbound", type: "image", body: "¿cuánto sale este?" },
      ],
      40,
      "form",
    );
    expect(turns).toEqual([
      { role: "user", content: "[The lead filled in a contact form.]" },
      { role: "assistant", content: "¡Hola! Gracias por escribirnos." },
      {
        role: "user",
        content:
          'Hola\nBusco 2 dormitorios\n[The lead sent a voice note. You cannot see or hear attachments.]\n[The lead sent an image with the caption "¿cuánto sale este?". You cannot see or hear attachments.]',
      },
    ]);
  });

  it("keeps only the most recent messages", () => {
    const messages = Array.from({ length: 10 }, (_, index) => ({
      direction: index % 2 === 0 ? ("inbound" as const) : ("outbound" as const),
      type: "text",
      body: `m${index}`,
    }));
    const turns = buildChatTurns(messages, 4, "whatsapp");
    expect(turns.map((turn) => turn.content)).toEqual(["m6", "m7", "m8", "m9"]);
  });

  it("says earlier messages are cut, not that a form came in, when a WhatsApp history starts with a reply", () => {
    const messages = Array.from({ length: 5 }, (_, index) => ({
      direction: index % 2 === 0 ? ("inbound" as const) : ("outbound" as const),
      type: "text",
      body: `m${index}`,
    }));
    expect(buildChatTurns(messages, 4, "whatsapp")).toEqual([
      {
        role: "user",
        content: "[Earlier messages of this conversation are not shown.]",
      },
      { role: "assistant", content: "m1" },
      { role: "user", content: "m2" },
      { role: "assistant", content: "m3" },
      { role: "user", content: "m4" },
    ]);
  });

  it("labels outbound messages imported from Kapso history as a person's", () => {
    const turns = buildChatTurns(
      [
        { direction: "inbound", type: "text", body: "Hola", imported: true },
        {
          direction: "outbound",
          type: "text",
          body: "Te llamo mañana.",
          imported: true,
        },
        { direction: "inbound", type: "text", body: "Dale" },
        { direction: "outbound", type: "text", body: "¡Perfecto!" },
      ],
      40,
      "whatsapp",
    );
    expect(turns).toEqual([
      { role: "user", content: "Hola" },
      { role: "assistant", content: `${ADVISOR_LABEL} Te llamo mañana.` },
      { role: "user", content: "Dale" },
      { role: "assistant", content: "¡Perfecto!" },
    ]);
  });

  it("marks what an advisor sent from the WhatsApp Business App as the advisor's, media included", () => {
    const fromApp = {
      direction: "outbound" as const,
      sentFromWhatsappApp: true,
    };
    const turns = buildChatTurns(
      [
        { direction: "inbound", type: "text", body: "Hola" },
        { direction: "outbound", type: "text", body: "¡Hola! ¿Qué buscás?" },
        {
          direction: "inbound",
          type: "text",
          body: "Quiero hablar con alguien",
        },
        { ...fromApp, type: "text", body: "Hola, soy Vicky." },
        { ...fromApp, type: "audio", body: "" },
        { ...fromApp, type: "audio", body: "Te llamo a las 5" },
        { ...fromApp, type: "image", body: "" },
        { ...fromApp, type: "image", body: "Este es el plano" },
        {
          ...fromApp,
          type: "document",
          body: "",
          mediaFileName: "Precios.pdf",
        },
        { ...fromApp, type: "video", body: "" },
      ],
      40,
      "whatsapp",
    );
    expect(turns.at(-1)).toEqual({
      role: "assistant",
      content: [
        `${ADVISOR_LABEL} Hola, soy Vicky.`,
        `${ADVISOR_LABEL} [Sent a voice note]`,
        `${ADVISOR_LABEL} [Sent a voice note. Transcript: "Te llamo a las 5"]`,
        `${ADVISOR_LABEL} [Sent an image]`,
        `${ADVISOR_LABEL} [Sent an image] Este es el plano`,
        `${ADVISOR_LABEL} [Sent file: Precios.pdf]`,
        `${ADVISOR_LABEL} [Sent a video]`,
      ].join("\n"),
    });
    expect(turns[1]).toEqual({
      role: "assistant",
      content: "¡Hola! ¿Qué buscás?",
    });
  });

  it("includes voice note transcripts and image attachments on user turns", () => {
    const turns = buildChatTurns(
      [
        {
          direction: "inbound",
          type: "audio",
          body: "Hola, busco un 2 dormitorios en Pocitos",
        },
        {
          direction: "inbound",
          type: "image",
          body: "¿Tienen algo parecido?",
          image: { mediaType: "image/png", base64: "AAAA" },
        },
      ],
      40,
      "whatsapp",
    );
    expect(turns).toEqual([
      {
        role: "user",
        content:
          '[The lead sent a voice note. Transcript: "Hola, busco un 2 dormitorios en Pocitos"]\n[The lead sent an image with the caption "¿Tienen algo parecido?".]',
        images: [{ mediaType: "image/png", base64: "AAAA" }],
      },
    ]);
  });
});
