import { describe, expect, it } from "vitest";
import {
  CALL_NOW_TIME,
  collectedOf,
  decideTurn,
  DEFAULT_UNAVAILABLE_MESSAGE,
  hasRequiredItems,
  MAX_SUMMARY_CHARS,
  mergeFields,
  stageForPrompt,
  stateForManualStage,
} from "../../src/engine/turn.js";
import type {
  ModelTurn,
  ThreadSnapshot,
  TurnRules,
} from "../../src/engine/types.js";

const rules: TurnRules = {
  maxReplyChars: 200,
  collect: [
    { key: "interest", required: true },
    { key: "budget", required: true },
    { key: "knowsProjects", required: true },
  ],
  messages: {
    fallback: "FALLBACK",
    needsHuman: "NEEDS_HUMAN",
    nonText: "NON_TEXT",
  },
};

const thread = (overrides: Partial<ThreadSnapshot> = {}): ThreadSnapshot => ({
  state: "qualify",
  collected: {},
  callTime: null,
  summary: null,
  ...overrides,
});
const model = (overrides: Partial<ModelTurn> = {}) =>
  ({
    kind: "model",
    output: {
      reply: "Ok.",
      intent: "continue",
      collected: {},
      callTime: null,
      needsHuman: false,
      callNow: false,
      forbiddenTopic: null,
      summary: null,
      ...overrides,
    },
  }) as const;
const qualified = {
  interest: "2 dormitorios",
  budget: "USD 150.000",
  knowsProjects: "No",
};

describe("decideTurn", () => {
  it("moves a new lead from greeting to qualify", () => {
    const decision = decideTurn(
      thread({ state: "greeting" }),
      model({ reply: "Hola, ¿qué buscás?" }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "qualify",
      reply: "Hola, ¿qué buscás?",
      crm: null,
      needsHuman: null,
    });
  });

  it("stays in qualify until every required item is stored", () => {
    const decision = decideTurn(
      thread(),
      model({ collected: { interest: "Para vivir", budget: "100k" } }),
      rules,
    );
    expect(decision.state).toBe("qualify");
    expect(decision.fields.collected).toEqual({
      interest: "Para vivir",
      budget: "100k",
    });
  });

  it("does not let intent=qualified skip the required items", () => {
    const decision = decideTurn(
      thread(),
      model({ intent: "qualified", collected: { interest: "Para vivir" } }),
      rules,
    );
    expect(decision.state).toBe("qualify");
    expect(decision.crm).toBeNull();
  });

  it("stays in qualify/qualifying when required items are stored with intent=continue and callTime=null, and allows a follow-up disqualification", () => {
    const first = decideTurn(
      thread({ collected: { knowsProjects: "No", budget: "100k" } }),
      model({
        collected: { interest: "Para vivir" },
        intent: "continue",
        reply: "¿Buscás compra o alquiler?",
      }),
      rules,
    );
    expect(first).toMatchObject({
      state: "qualify",
      stage: "qualifying",
      crm: null,
    });

    const second = decideTurn(
      thread({
        state: first.state,
        stage: first.stage,
        collected: first.fields.collected,
        callTime: first.fields.callTime,
      }),
      model({
        intent: "disqualified",
        reply: "Solo trabajamos venta, no alquileres.",
      }),
      rules,
    );
    expect(second).toMatchObject({
      state: "closed",
      stage: "disqualified",
      crm: "close",
    });
  });

  it("does not let a pre-existing callTime bypass intent=continue while clarifying fit", () => {
    const turn1 = decideTurn(
      thread({ state: "greeting" }),
      model({
        collected: { interest: "2 dormitorios" },
        callTime: "Por WhatsApp",
        intent: "continue",
      }),
      rules,
    );
    expect(turn1).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      fields: { callTime: "Por WhatsApp" },
      crm: null,
    });

    const turn2 = decideTurn(
      thread({
        stage: turn1.stage,
        state: turn1.state,
        collected: turn1.fields.collected,
        callTime: turn1.fields.callTime,
      }),
      model({
        collected: { budget: "USD 15.000", knowsProjects: "No" },
        callTime: null,
        intent: "continue",
      }),
      rules,
    );
    expect(turn2).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      fields: { callTime: "Por WhatsApp" },
      crm: null,
    });

    const disq = decideTurn(
      thread({
        stage: turn2.stage,
        state: turn2.state,
        collected: turn2.fields.collected,
        callTime: turn2.fields.callTime,
      }),
      model({ intent: "disqualified", reply: "No trabajamos esa opción." }),
      rules,
    );
    expect(disq).toMatchObject({
      stage: "disqualified",
      state: "closed",
      crm: "close",
    });

    const qual = decideTurn(
      thread({
        stage: turn2.stage,
        state: turn2.state,
        collected: turn2.fields.collected,
        callTime: turn2.fields.callTime,
      }),
      model({ intent: "qualified", callTime: null }),
      rules,
    );
    expect(qual).toMatchObject({
      stage: "to_contact",
      state: "answer",
      fields: { callTime: "Por WhatsApp" },
      crm: "handoff",
    });
  });

  it("moves to to_contact/handoff with crm=handoff once required items are stored and intent=qualified, in any order", () => {
    const decision = decideTurn(
      thread({ collected: { knowsProjects: "No", budget: "100k" } }),
      model({
        collected: { interest: "Para vivir" },
        intent: "qualified",
        reply: "¿Cuándo te llamamos?",
      }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "handoff",
      stage: "to_contact",
      crm: "handoff",
    });
  });

  it("does not wait for optional items", () => {
    const withOptional: TurnRules = {
      ...rules,
      collect: [
        { key: "budget", required: true },
        { key: "zone", required: false },
      ],
    };
    const decision = decideTurn(
      thread(),
      model({ collected: { budget: "USD 200.000" }, intent: "qualified" }),
      withOptional,
    );
    expect(decision).toMatchObject({
      state: "handoff",
      stage: "to_contact",
      crm: "handoff",
    });
    expect(
      hasRequiredItems(
        { collected: { zone: "Pocitos" }, callTime: null },
        withOptional.collect,
      ),
    ).toBe(false);
  });

  it("treats a value under a key the company does not ask for as nothing", () => {
    const decision = decideTurn(
      thread({ collected: { interest: "x", budget: "y" } }),
      model({ collected: { somethingElse: "z" } }),
      rules,
    );
    expect(decision.state).toBe("qualify");
    expect(decision.fields.collected).toEqual({ interest: "x", budget: "y" });
  });

  it("writes the CRM once, on the turn that completes the handoff", () => {
    const first = decideTurn(
      thread({ state: "handoff", stage: "to_contact", collected: qualified }),
      model({ callTime: "Mañana a las 10" }),
      rules,
    );
    expect(first).toMatchObject({
      state: "answer",
      stage: "to_contact",
      crm: "handoff",
    });

    const again = decideTurn(
      thread({
        state: "answer",
        stage: "to_contact",
        collected: qualified,
        callTime: "Mañana a las 10",
      }),
      model(),
      rules,
    );
    expect(again).toMatchObject({
      state: "answer",
      stage: "to_contact",
      crm: null,
    });
  });

  it("completes the handoff in a single turn when the lead gives everything at once", () => {
    const decision = decideTurn(
      thread({ state: "greeting" }),
      model({ collected: qualified, callTime: "Hoy 18 h" }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "answer",
      stage: "to_contact",
      crm: "handoff",
    });
  });

  it("closes the thread and writes the CRM when the lead is not interested", () => {
    const decision = decideTurn(
      thread({ collected: { interest: "x" } }),
      model({ intent: "not_interested", reply: "Gracias." }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "closed",
      crm: "close",
      reply: "Gracias.",
      needsHuman: null,
    });
  });

  it("reopens a closed thread in answer and keeps what it knew", () => {
    const decision = decideTurn(
      thread({ state: "closed", collected: { interest: "x" } }),
      model({ reply: "Claro." }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "answer",
      fields: { collected: { interest: "x" } },
    });
  });

  it("asks for a call time again after a reopened closed thread re-qualifies with required items", () => {
    const stillChecking = decideTurn(
      thread({ state: "closed", stage: "not_interested" }),
      model({ collected: qualified }),
      rules,
    );
    expect(stillChecking).toMatchObject({
      state: "answer",
      stage: "not_interested",
      crm: null,
    });

    const decision = decideTurn(
      thread({ state: "closed", stage: "not_interested" }),
      model({ collected: qualified, intent: "qualified" }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "handoff",
      stage: "to_contact",
      crm: "handoff",
    });
  });

  it("sends the fixed line, stops, and writes the CRM when the lead needs a person", () => {
    const decision = decideTurn(
      thread(),
      model({ needsHuman: true, reply: "Te paso con alguien" }),
      rules,
    );
    expect(decision).toMatchObject({
      reply: "NEEDS_HUMAN",
      needsHuman: { reason: "lead_needs_human" },
      crm: "needs_human",
      state: "qualify",
    });
  });

  it("never sends the model's words on a forbidden topic: the engine sends the fixed line and stops", () => {
    const decision = decideTurn(
      thread({ collected: { interest: "Para invertir" } }),
      model({
        reply: "La rentabilidad es del 8% anual",
        forbiddenTopic: "Rentabilidad futura",
        collected: { budget: "USD 120.000" },
        summary: "- Quiere invertir.\n- Preguntó por la rentabilidad.",
      }),
      rules,
    );
    expect(decision).toMatchObject({
      reply: "NEEDS_HUMAN",
      needsHuman: { reason: "forbidden_topic: Rentabilidad futura" },
      crm: "needs_human",
      state: "qualify",
      summary: "- Quiere invertir.\n- Preguntó por la rentabilidad.",
    });
    expect(decision.fields.collected).toEqual({
      interest: "Para invertir",
      budget: "USD 120.000",
    });
  });

  it("puts the forbidden-topic flag ahead of every other path", () => {
    for (const overrides of [
      { intent: "not_interested" as const },
      { needsHuman: true },
      { reply: "  " },
      { collected: qualified, callTime: "mañana" },
    ]) {
      const decision = decideTurn(
        thread(),
        model({ forbiddenTopic: "Rentabilidad futura", ...overrides }),
        rules,
      );
      expect(decision.reply).toBe("NEEDS_HUMAN");
      expect(decision.needsHuman?.reason).toMatch(/^forbidden_topic: /);
      expect(decision.crm).toBe("needs_human");
    }
  });

  it("sends the model's reply when no flag is set, whatever it says", () => {
    const decision = decideTurn(
      thread(),
      model({ reply: "La entrega es en 2027." }),
      rules,
    );
    expect(decision.reply).toBe("La entrega es en 2027.");
    expect(decision.needsHuman).toBeNull();
  });

  it("falls back and waits for a person when the model fails, keeping the summary", () => {
    const decision = decideTurn(
      thread({ collected: { interest: "x" }, summary: "- Busca x." }),
      { kind: "model_failure", reason: "timeout" },
      rules,
    );
    expect(decision).toMatchObject({
      reply: "FALLBACK",
      needsHuman: { reason: "model_failure: timeout" },
      crm: "needs_human",
      fields: { collected: { interest: "x" } },
      summary: "- Busca x.",
    });
  });

  it("asks the lead to type when only audio or images arrived", () => {
    const decision = decideTurn(
      thread({ state: "greeting" }),
      { kind: "non_text" },
      rules,
    );
    expect(decision).toMatchObject({
      reply: "NON_TEXT",
      state: "greeting",
      crm: null,
      needsHuman: null,
    });
  });

  it("treats an empty model reply as a failure", () => {
    const decision = decideTurn(thread(), model({ reply: "   " }), rules);
    expect(decision.needsHuman?.reason).toBe("empty_reply");
  });

  it("caps long replies", () => {
    const long = `${"Primera frase corta. ".repeat(20)}Final`;
    const decision = decideTurn(thread(), model({ reply: long }), rules);
    expect(decision.reply.length).toBeLessThanOrEqual(200);
    expect(decision.reply.endsWith(".")).toBe(true);
  });

  it("replaces the summary every turn, keeps it when the model sends none, and caps it", () => {
    const previous = thread({ summary: "- Antes." });
    expect(
      decideTurn(previous, model({ summary: "- Ahora." }), rules).summary,
    ).toBe("- Ahora.");
    expect(decideTurn(previous, model({ summary: " " }), rules).summary).toBe(
      "- Antes.",
    );
    const capped = decideTurn(
      previous,
      model({ summary: `- ${"x".repeat(2_000)}` }),
      rules,
    ).summary!;
    expect(capped.length).toBe(MAX_SUMMARY_CHARS);
    expect(capped.endsWith("…")).toBe(true);

    expect(
      decideTurn(
        previous,
        model({
          summary: '- Punto uno\\n- Punto dos"',
        }),
        rules,
      ).summary,
    ).toBe("- Punto uno\n- Punto dos");
  });
});

describe("lead stage", () => {
  it("moves Calificando to Por contactar once every required item is stored and intent=qualified or callTime is set", () => {
    expect(
      decideTurn(thread(), model({ collected: { interest: "x" } }), rules)
        .stage,
    ).toBe("qualifying");
    const stillQualifying = decideTurn(
      thread({ collected: { interest: "x", budget: "y" } }),
      model({ collected: { knowsProjects: "No" } }),
      rules,
    );
    expect(stillQualifying).toMatchObject({
      state: "qualify",
      stage: "qualifying",
      crm: null,
    });

    const byQualified = decideTurn(
      thread({ collected: { interest: "x", budget: "y" } }),
      model({ collected: { knowsProjects: "No" }, intent: "qualified" }),
      rules,
    );
    expect(byQualified).toMatchObject({
      state: "handoff",
      stage: "to_contact",
      crm: "handoff",
    });

    const byCallTime = decideTurn(
      thread({ collected: { interest: "x", budget: "y" } }),
      model({
        collected: { knowsProjects: "No" },
        callTime: "Mañana a las 10",
      }),
      rules,
    );
    expect(byCallTime).toMatchObject({
      state: "answer",
      stage: "to_contact",
      crm: "handoff",
    });
  });

  it("never moves Por contactar back, whatever the lead writes next", () => {
    const handedOff = thread({
      state: "answer",
      stage: "to_contact",
      collected: qualified,
      callTime: "mañana",
    });
    for (const input of [
      model({ reply: "La entrega es en 2027." }),
      model({ intent: "not_interested" }),
      model({ needsHuman: true }),
      model({ forbiddenTopic: "Rentabilidad futura" }),
      { kind: "non_text" } as const,
      { kind: "model_failure", reason: "timeout" } as const,
    ]) {
      expect(decideTurn(handedOff, input, rules).stage).toBe("to_contact");
    }
  });

  it("keeps Por contactar even when the config gained a required item since", () => {
    const decision = decideTurn(
      thread({ state: "answer", stage: "to_contact", collected: qualified }),
      model(),
      {
        ...rules,
        collect: [...rules.collect, { key: "zone", required: true }],
      },
    );
    expect(decision.stage).toBe("to_contact");
  });

  it("keeps Contactado: only a person sets it, and nothing the bot decides changes it", () => {
    const contacted = thread({ state: "answer", stage: "contacted" });
    expect(
      decideTurn(contacted, model({ intent: "not_interested" }), rules).stage,
    ).toBe("contacted");
    expect(
      decideTurn(contacted, model({ collected: qualified }), rules).stage,
    ).toBe("contacted");
  });

  it("moves Calificando to Sin interés, and back to Por contactar only when the lead re-qualifies", () => {
    expect(
      decideTurn(thread(), model({ intent: "not_interested" }), rules).stage,
    ).toBe("not_interested");

    const notInterested = thread({ state: "closed", stage: "not_interested" });
    expect(decideTurn(notInterested, model(), rules).stage).toBe(
      "not_interested",
    );
    expect(
      decideTurn(notInterested, model({ collected: qualified }), rules).stage,
    ).toBe("not_interested");
    expect(
      decideTurn(
        notInterested,
        model({ collected: qualified, intent: "qualified" }),
        rules,
      ),
    ).toMatchObject({
      stage: "to_contact",
      state: "handoff",
      crm: "handoff",
    });
    expect(
      decideTurn(
        notInterested,
        model({ collected: qualified, callTime: "Mañana" }),
        rules,
      ),
    ).toMatchObject({
      stage: "to_contact",
      state: "answer",
      crm: "handoff",
    });

    const alreadyKnown = thread({
      state: "closed",
      stage: "not_interested",
      collected: qualified,
    });
    expect(
      decideTurn(alreadyKnown, model({ reply: "Gracias" }), rules).stage,
    ).toBe("not_interested");
    expect(
      decideTurn(alreadyKnown, model({ intent: "qualified" }), rules),
    ).toMatchObject({
      stage: "to_contact",
      state: "handoff",
      crm: "handoff",
    });

    const alreadyKnownWithCallTime = thread({
      state: "closed",
      stage: "not_interested",
      collected: qualified,
      callTime: "Mañana",
    });
    expect(
      decideTurn(alreadyKnownWithCallTime, model({ reply: "Gracias" }), rules)
        .stage,
    ).toBe("not_interested");
    expect(
      decideTurn(
        alreadyKnownWithCallTime,
        model({ intent: "qualified" }),
        rules,
      ),
    ).toMatchObject({
      stage: "to_contact",
      state: "answer",
      crm: "handoff",
    });
  });

  it("does not hand off on a turn where the bot stops itself", () => {
    const decision = decideTurn(
      thread({ collected: { interest: "x", budget: "y" } }),
      model({ collected: { knowsProjects: "No" }, needsHuman: true }),
      rules,
    );
    expect(decision.stage).toBe("qualifying");
  });
});

describe("a lead who wants to talk to a person now (callNow)", () => {
  it("goes to Por contactar right away with required items missing, call time Lo antes posible", () => {
    const decision = decideTurn(
      thread({ state: "greeting", collected: { interest: "2 dormitorios" } }),
      model({
        callNow: true,
        reply:
          "Un asesor te contacta lo antes posible. Si preferís, llamá al 2600 0000.",
      }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "answer",
      stage: "to_contact",
      fields: {
        collected: { interest: "2 dormitorios" },
        callTime: CALL_NOW_TIME,
      },
      reply:
        "Un asesor te contacta lo antes posible. Si preferís, llamá al 2600 0000.",
      needsHuman: null,
      crm: "handoff",
    });
    expect(CALL_NOW_TIME).toBe("Lo antes posible");
  });

  it("also brings back a Sin interés lead, and never moves Contactado", () => {
    expect(
      decideTurn(
        thread({ state: "closed", stage: "not_interested" }),
        model({ callNow: true }),
        rules,
      ).stage,
    ).toBe("to_contact");
    expect(
      decideTurn(
        thread({ state: "answer", stage: "contacted" }),
        model({ callNow: true }),
        rules,
      ).stage,
    ).toBe("contacted");
  });

  it("does not override a forbidden topic or a lead who needs a person", () => {
    expect(
      decideTurn(
        thread(),
        model({ callNow: true, forbiddenTopic: "Rentabilidad futura" }),
        rules,
      ),
    ).toMatchObject({ stage: "qualifying", reply: "NEEDS_HUMAN" });
    expect(
      decideTurn(thread(), model({ callNow: true, needsHuman: true }), rules),
    ).toMatchObject({ stage: "qualifying", reply: "NEEDS_HUMAN" });
  });

  it("preserves a preferred channel or time extracted on the callNow turn, and defaults to Lo antes posible when omitted", () => {
    const byMessage = decideTurn(
      thread({ state: "qualify" }),
      model({
        callNow: true,
        callTime: "Por WhatsApp",
        reply: "Un asesor te va a escribir por WhatsApp a la brevedad.",
      }),
      rules,
    );
    expect(byMessage).toMatchObject({
      state: "answer",
      stage: "to_contact",
      fields: { callTime: "Por WhatsApp" },
      crm: "handoff",
    });

    const urgentLater = decideTurn(
      thread({ state: "handoff", callTime: "Mañana a las 10" }),
      model({
        callNow: true,
        callTime: null,
        reply: "Un asesor te contacta lo antes posible.",
      }),
      rules,
    );
    expect(urgentLater).toMatchObject({
      state: "answer",
      stage: "to_contact",
      fields: { callTime: CALL_NOW_TIME },
      crm: "handoff",
    });
  });

  it("leaves the normal path unchanged without the flag", () => {
    const decision = decideTurn(
      thread(),
      model({ collected: { interest: "Para vivir" } }),
      rules,
    );
    expect(decision).toMatchObject({
      state: "qualify",
      stage: "qualifying",
      fields: { callTime: null },
      crm: null,
    });
  });
});

describe("a company with no required items", () => {
  const allOptional: TurnRules = {
    ...rules,
    collect: [
      { key: "interest", required: false },
      { key: "budget", required: false },
      { key: "knowsProjects", required: false },
    ],
  };

  it("stays in qualify on a greeting or exploratory Q&A without pushing to handoff", () => {
    const first = decideTurn(
      thread({ state: "greeting" }),
      model({ reply: "Hola, ¿qué buscás?" }),
      allOptional,
    );
    expect(first).toMatchObject({
      state: "qualify",
      stage: "qualifying",
      crm: null,
    });

    const second = decideTurn(
      thread({ state: "qualify", collected: { interest: "2 dormitorios" } }),
      model({ reply: "Tenemos proyectos en Tres Cruces y Libertad." }),
      allOptional,
    );
    expect(second).toMatchObject({
      state: "qualify",
      stage: "qualifying",
      crm: null,
    });
  });

  it("moves the lead to Por contactar once it gives a call time or preferred channel", () => {
    const withTime = decideTurn(
      thread({ state: "qualify" }),
      model({ callTime: "Mañana a las 10" }),
      allOptional,
    );
    expect(withTime).toMatchObject({
      state: "answer",
      stage: "to_contact",
      fields: { callTime: "Mañana a las 10" },
      crm: "handoff",
    });

    const byMessage = decideTurn(
      thread({ state: "qualify" }),
      model({
        intent: "qualified",
        callTime: "Por mensaje / WhatsApp",
        reply: "Un asesor te va a escribir por WhatsApp a la brevedad.",
      }),
      allOptional,
    );
    expect(byMessage).toMatchObject({
      state: "answer",
      stage: "to_contact",
      fields: { callTime: "Por mensaje / WhatsApp" },
      crm: "handoff",
    });
  });

  it("moves the lead to Por contactar on intent=qualified even when callTime is null", () => {
    const decision = decideTurn(
      thread({
        state: "qualify",
        collected: { interest: "2 dormitorios, Tres Cruces" },
      }),
      model({
        intent: "qualified",
        callTime: null,
        reply:
          "Entendido. Un asesor te va a escribir por WhatsApp con los planos.",
      }),
      allOptional,
    );
    expect(decision).toMatchObject({
      state: "handoff",
      stage: "to_contact",
      fields: { callTime: null },
      crm: "handoff",
    });
  });

  it("puts a manually reopened all-optional thread back into qualify when callTime is null", () => {
    expect(
      stateForManualStage(
        thread({ state: "answer", callTime: null }),
        "qualifying",
        allOptional.collect,
      ),
    ).toBe("qualify");
  });
});

describe("mergeFields", () => {
  it("lets a new answer replace the old one and ignores blanks", () => {
    expect(
      mergeFields(
        {
          collected: { interest: "Para vivir", budget: "100k" },
          callTime: null,
        },
        {
          collected: { interest: "  ", budget: "Mejor 150k", other: "x" },
          callTime: null,
        },
        rules.collect,
      ),
    ).toEqual({
      collected: { interest: "Para vivir", budget: "Mejor 150k" },
      callTime: null,
    });
  });
});

describe("collectedOf", () => {
  it("keeps only non-empty text values", () => {
    expect(
      collectedOf({ interest: " Para vivir ", budget: "", knows: true }),
    ).toEqual({ interest: "Para vivir" });
    expect(collectedOf(null)).toEqual({});
    expect(collectedOf(["x"])).toEqual({});
  });
});

describe("stageForPrompt", () => {
  it("shows a completed handoff and a closed thread as answer", () => {
    expect(
      stageForPrompt(
        thread({ state: "handoff", collected: qualified, callTime: "x" }),
        rules.collect,
      ),
    ).toBe("answer");
    expect(
      stageForPrompt(
        thread({ state: "handoff", collected: qualified }),
        rules.collect,
      ),
    ).toBe("handoff");
    expect(stageForPrompt(thread({ state: "closed" }), rules.collect)).toBe(
      "answer",
    );
  });
});

describe("after a person picks the stage", () => {
  it("puts the conversation step where that stage expects it", () => {
    const answered = thread({
      state: "answer",
      collected: qualified,
      callTime: "mañana",
    });
    expect(stateForManualStage(answered, "not_interested", rules.collect)).toBe(
      "closed",
    );
    expect(
      stateForManualStage(
        thread({ state: "answer", collected: { interest: "x" } }),
        "qualifying",
        rules.collect,
      ),
    ).toBe("qualify");
    expect(
      stateForManualStage(
        thread({ state: "closed", collected: qualified }),
        "qualifying",
        rules.collect,
      ),
    ).toBe("qualify");
    expect(stateForManualStage(answered, "qualifying", rules.collect)).toBe(
      "qualify",
    );
    expect(
      stateForManualStage(
        thread({ state: "closed" }),
        "to_contact",
        rules.collect,
      ),
    ).toBe("answer");
    expect(
      stateForManualStage(
        thread({ state: "closed" }),
        "contacted",
        rules.collect,
      ),
    ).toBe("answer");
    expect(
      stateForManualStage(
        thread({ state: "handoff" }),
        "to_contact",
        rules.collect,
      ),
    ).toBe("handoff");
    expect(
      stateForManualStage(
        thread({ state: "greeting" }),
        "not_interested",
        rules.collect,
      ),
    ).toBe("greeting");
  });

  it("moves forward again from a stage a person set back: Calificando with every item waits for intent=qualified or callTime", () => {
    const backToQualifying = thread({
      state: "qualify",
      stage: "qualifying",
      stageChangedByEmail: "vicky@altamira.uy",
      collected: qualified,
    });
    expect(decideTurn(backToQualifying, model(), rules)).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      crm: null,
    });
    expect(
      decideTurn(backToQualifying, model({ intent: "qualified" }), rules),
    ).toMatchObject({
      stage: "to_contact",
      state: "handoff",
      crm: "handoff",
    });
    expect(
      decideTurn(backToQualifying, model({ callTime: "Mañana" }), rules),
    ).toMatchObject({
      stage: "to_contact",
      state: "answer",
      crm: "handoff",
    });
  });

  it("keeps a Sin interés a person set until the lead re-qualifies or asks for a person", () => {
    const marked = thread({
      state: "closed",
      stage: "not_interested",
      stageChangedByEmail: "vicky@altamira.uy",
      collected: qualified,
    });
    expect(
      decideTurn(marked, model({ reply: "La entrega es en 2027." }), rules)
        .stage,
    ).toBe("not_interested");
    expect(decideTurn(marked, model({ callNow: true }), rules).stage).toBe(
      "to_contact",
    );
  });
});

describe("disqualified, no_response, custom stages, consistency, and sendFileIds", () => {
  it("moves Calificando to Descalificado when intent=disqualified and reopens if re-qualified", () => {
    const disq = decideTurn(
      thread(),
      model({ intent: "disqualified", reply: "No trabajamos esa zona." }),
      rules,
    );
    expect(disq).toMatchObject({
      stage: "disqualified",
      state: "closed",
      crm: "close",
      sendFileIds: [],
    });

    const stillChecking = decideTurn(
      thread({ state: "closed", stage: "disqualified" }),
      model({ collected: qualified, reply: "¿Podés contarme un poco más?" }),
      rules,
    );
    expect(stillChecking).toMatchObject({
      stage: "disqualified",
      state: "answer",
      crm: null,
    });

    const stillCheckingWithStaleCallTime = decideTurn(
      thread({
        state: "closed",
        stage: "disqualified",
        collected: { interest: "2 dormitorios" },
        callTime: "Por WhatsApp",
      }),
      model({
        collected: { budget: "USD 150.000", knowsProjects: "No" },
        callTime: null,
        intent: "continue",
      }),
      rules,
    );
    expect(stillCheckingWithStaleCallTime).toMatchObject({
      stage: "disqualified",
      state: "answer",
      crm: null,
    });

    const reopened = decideTurn(
      thread({ state: "closed", stage: "disqualified" }),
      model({ collected: qualified, intent: "qualified", reply: "¡Genial!" }),
      rules,
    );
    expect(reopened).toMatchObject({
      stage: "to_contact",
      state: "handoff",
      crm: "handoff",
    });

    const reopenedWithCallTime = decideTurn(
      thread({ state: "closed", stage: "disqualified" }),
      model({
        collected: qualified,
        callTime: "Mañana a las 11",
        reply: "¡Genial!",
      }),
      rules,
    );
    expect(reopenedWithCallTime).toMatchObject({
      stage: "to_contact",
      state: "answer",
      crm: "handoff",
    });
  });

  it("never sets state=closed or crm=close when a to_contact or custom-stage lead says not_interested (LUI-18)", () => {
    for (const stage of ["to_contact", "contacted", "visit_scheduled"]) {
      for (const intent of ["not_interested", "disqualified"] as const) {
        const decision = decideTurn(
          thread({
            state: "answer",
            stage,
            collected: qualified,
            callTime: "mañana",
          }),
          model({ intent, reply: "Sin problema, quedamos a disposición." }),
          rules,
        );
        expect(decision.stage).toBe(stage);
        expect(decision.state).toBe("answer");
        expect(decision.crm).toBe("update");
      }
    }
  });

  it("re-enters qualifying when a no_response lead replies, and promotes only when ready", () => {
    const back = decideTurn(
      thread({ state: "closed", stage: "no_response" }),
      model({
        collected: { interest: "2 dormitorios" },
        reply: "¡Qué bueno verte de nuevo!",
      }),
      rules,
    );
    expect(back).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      crm: null,
    });

    const allFilledContinue = decideTurn(
      thread({ state: "closed", stage: "no_response" }),
      model({ collected: qualified, intent: "continue" }),
      rules,
    );
    expect(allFilledContinue).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      crm: null,
    });

    const allFilledQualified = decideTurn(
      thread({ state: "closed", stage: "no_response" }),
      model({ collected: qualified, intent: "qualified" }),
      rules,
    );
    expect(allFilledQualified).toMatchObject({
      stage: "to_contact",
      state: "handoff",
      crm: "handoff",
    });

    const allFilledCallTime = decideTurn(
      thread({ state: "closed", stage: "no_response" }),
      model({ collected: qualified, callTime: "Hoy 17 h" }),
      rules,
    );
    expect(allFilledCallTime).toMatchObject({
      stage: "to_contact",
      state: "answer",
      crm: "handoff",
    });
  });

  it("caps and deduplicates sendFileIds, and strips them on stop/close paths", () => {
    const normal = decideTurn(
      thread(),
      model({ sendFileIds: ["f1", "f1", "f2", "f3"] }),
      rules,
    );
    expect(normal.sendFileIds).toEqual(["f1", "f2"]);

    expect(
      decideTurn(
        thread(),
        model({ needsHuman: true, sendFileIds: ["f1"] }),
        rules,
      ).sendFileIds,
    ).toEqual([]);
    expect(
      decideTurn(
        thread(),
        model({ forbiddenTopic: "Rentabilidad", sendFileIds: ["f1"] }),
        rules,
      ).sendFileIds,
    ).toEqual([]);
    expect(
      decideTurn(
        thread(),
        model({ intent: "not_interested", sendFileIds: ["f1"] }),
        rules,
      ).sendFileIds,
    ).toEqual([]);
  });

  it("returns normalized multi-bubble replies for model turns and single-bubble replies on fixed-line paths", () => {
    const multi = decideTurn(
      thread({ state: "greeting" }),
      model({
        reply: "",
        replies: [
          "Hola, soy Sofía.",
          "Tenemos opciones de 2 dormitorios.",
          "¿Para vivir o invertir?",
        ],
      }),
      rules,
    );
    expect(multi.replies).toEqual([
      "Hola, soy Sofía.",
      "Tenemos opciones de 2 dormitorios.",
      "¿Para vivir o invertir?",
    ]);
    expect(multi.reply).toBe(
      "Hola, soy Sofía.\n\nTenemos opciones de 2 dormitorios.\n\n¿Para vivir o invertir?",
    );

    expect(
      decideTurn(thread(), model({ needsHuman: true }), rules).replies,
    ).toEqual(["NEEDS_HUMAN"]);
    expect(
      decideTurn(thread(), model({ forbiddenTopic: "Rentabilidad" }), rules)
        .replies,
    ).toEqual(["NEEDS_HUMAN"]);
    expect(decideTurn(thread(), { kind: "non_text" }, rules).replies).toEqual([
      "NON_TEXT",
    ]);
    expect(decideTurn(thread(), { kind: "unavailable" }, rules)).toMatchObject({
      state: "qualify",
      stage: "qualifying",
      reply: DEFAULT_UNAVAILABLE_MESSAGE,
      replies: [DEFAULT_UNAVAILABLE_MESSAGE],
      needsHuman: null,
      crm: null,
    });
    expect(
      decideTurn(thread(), { kind: "model_failure", reason: "timeout" }, rules)
        .replies,
    ).toEqual(["FALLBACK"]);
    expect(
      decideTurn(thread(), model({ reply: "", replies: ["  "] }), rules)
        .replies,
    ).toEqual(["FALLBACK"]);
  });
});
