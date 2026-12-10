import { describe, expect, it } from "vitest";
import {
  orderOutboundSteps,
  sentFilesAfterReplyIndex,
} from "../../src/engine/outbound-order.js";

const text = (body: string) => ({ kind: "text" as const, body });
const file = (name: string) => ({ kind: "file" as const, file: name });

describe("sentFilesAfterReplyIndex", () => {
  it("puts files before the closing question of a turn of several bubbles", () => {
    expect(
      sentFilesAfterReplyIndex(["Hola.", "Te paso el brochure.", "¿Te sirve?"]),
    ).toBe(1);
    expect(
      sentFilesAfterReplyIndex(["Te paso el brochure.", "¿Te sirve?"]),
    ).toBe(0);
  });

  it("puts files last when the turn does not end on a question", () => {
    expect(
      sentFilesAfterReplyIndex(["Hola.", "Te paso el brochure.", "Saludos."]),
    ).toBe(2);
  });

  it("puts files after a single bubble even when it asks something", () => {
    expect(sentFilesAfterReplyIndex(["Te paso el brochure, ¿te sirve?"])).toBe(
      0,
    );
  });

  it("does not take a question mark inside a link for a question", () => {
    expect(
      sentFilesAfterReplyIndex([
        "Te paso el brochure.",
        "Más info en https://altamira.uy/proyectos?zona=centro",
      ]),
    ).toBe(1);
    expect(
      sentFilesAfterReplyIndex([
        "Te paso el brochure.",
        "Mirá https://altamira.uy/p?id=1 ¿Te gusta?",
      ]),
    ).toBe(0);
    expect(
      sentFilesAfterReplyIndex([
        "Te paso el brochure.",
        "¿Ya viste https://altamira.uy/proyectos?",
      ]),
    ).toBe(0);
    expect(
      sentFilesAfterReplyIndex([
        "Te paso el brochure.",
        "Did you check https://altamira.uy/proyectos?",
      ]),
    ).toBe(0);
  });
});

describe("orderOutboundSteps", () => {
  it("sends the files before the closing question", () => {
    expect(
      orderOutboundSteps(
        ["Hola.", "Te paso el brochure.", "¿Es para vivir o invertir?"],
        ["Brochure.pdf"],
      ),
    ).toEqual([
      text("Hola."),
      text("Te paso el brochure."),
      file("Brochure.pdf"),
      text("¿Es para vivir o invertir?"),
    ]);
  });

  it("sends the files last when the turn does not end on a question", () => {
    expect(
      orderOutboundSteps(["Hola.", "Te paso el brochure."], ["Brochure.pdf"]),
    ).toEqual([
      text("Hola."),
      text("Te paso el brochure."),
      file("Brochure.pdf"),
    ]);
  });

  it("keeps several files together, in the model's order", () => {
    expect(
      orderOutboundSteps(
        ["Te paso el brochure y el plano.", "¿Cuál te interesa?"],
        ["Brochure.pdf", "Plano.png"],
      ),
    ).toEqual([
      text("Te paso el brochure y el plano."),
      file("Brochure.pdf"),
      file("Plano.png"),
      text("¿Cuál te interesa?"),
    ]);
  });

  it("sends only the bubbles when there are no files", () => {
    expect(orderOutboundSteps(["Hola.", "¿Qué buscas?"], [])).toEqual([
      text("Hola."),
      text("¿Qué buscas?"),
    ]);
  });

  it("sends only the files when there are no bubbles", () => {
    expect(orderOutboundSteps([], ["Brochure.pdf"])).toEqual([
      file("Brochure.pdf"),
    ]);
  });
});
