import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import {
  createCompany,
  createTestContext,
  resetDb,
  testDb,
} from "../support/harness.js";
import {
  makeDocx,
  makePdf,
  makeSpreadsheet,
} from "../support/file-fixtures.js";

const db = testDb();
let app: ReturnType<typeof createApp>;
const auth = { Authorization: "Bearer dev:operador@test.com" };
const limits = {
  maxFileBytes: 200_000,
  maxCharsPerFile: 400,
  maxCharsTotal: 600,
};

beforeEach(async () => {
  await resetDb();
  const company = await createCompany(db, {
    slug: "altamira",
    config: { knowledge: limits },
  });
  const other = await createCompany(db, { slug: "otra" });
  await db.operator.create({
    data: { email: "operador@test.com", companyId: company.id },
  });
  await db.knowledgeFile.create({
    data: {
      companyId: other.id,
      name: "ajeno.txt",
      nameKey: "ajeno.txt",
      format: "txt",
      mimeType: "text/plain",
      sizeBytes: 5,
      sha256: "x",
      text: "ajeno",
      charCount: 5,
    },
  });
  app = createApp(createTestContext());
});

const upload = (name: string, data: Buffer) =>
  request(app)
    .post("/internal/knowledge/files")
    .set(auth)
    .attach("file", data, name);

describe("knowledge files", () => {
  it("extracts and stores an uploaded file, and reports usage against the limits", async () => {
    const response = await upload(
      "Precios Año 2026.xlsx",
      makeSpreadsheet([["Torre Sur", "USD 150.000"]], "xlsx"),
    ).expect(201);
    expect(response.body).toMatchObject({
      replaced: false,
      file: {
        name: "Precios Año 2026.xlsx",
        format: "xlsx",
        formatLabel: "Excel",
        uploadedBy: "operador@test.com",
      },
    });

    const list = await request(app)
      .get("/internal/knowledge/files")
      .set(auth)
      .expect(200);
    expect(list.body.files.map((file: { name: string }) => file.name)).toEqual([
      "Precios Año 2026.xlsx",
    ]);
    expect(list.body.usage).toMatchObject({
      ...limits,
      usedChars: response.body.file.charCount,
    });
    expect(list.body.acceptedExtensions).toContain(".pdf");

    const detail = await request(app)
      .get(`/internal/knowledge/files/${response.body.file.id}`)
      .set(auth)
      .expect(200);
    expect(detail.body.file.text).toBe(
      "## Hoja: Precios\nTorre Sur,USD 150.000",
    );
  });

  it("replaces a file uploaded again with the same name, in any case", async () => {
    const first = await upload(
      "faq.docx",
      await makeDocx(["Entrega 2027"]),
    ).expect(201);
    const second = await upload(
      "FAQ.docx",
      await makeDocx(["Entrega 2028"]),
    ).expect(200);
    expect(second.body).toMatchObject({
      replaced: true,
      file: { id: first.body.file.id, name: "FAQ.docx" },
    });
    expect(
      await db.knowledgeFile.count({ where: { name: { not: "ajeno.txt" } } }),
    ).toBe(1);
    const stored = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: first.body.file.id },
    });
    expect(stored.text).toBe("Entrega 2028");
  });

  it("replaces a specific file with one that has another name", async () => {
    const first = await upload("viejo.pdf", makePdf("Precio viejo")).expect(
      201,
    );
    await upload("otro.txt", Buffer.from("otro")).expect(201);
    const replaced = await request(app)
      .put(`/internal/knowledge/files/${first.body.file.id}`)
      .set(auth)
      .attach("file", makePdf("Precio nuevo"), "nuevo.pdf")
      .expect(200);
    expect(replaced.body.file).toMatchObject({
      id: first.body.file.id,
      name: "nuevo.pdf",
    });

    await request(app)
      .put(`/internal/knowledge/files/${first.body.file.id}`)
      .set(auth)
      .attach("file", Buffer.from("x"), "otro.txt")
      .expect(409);
  });

  it("explains what is wrong with a rejected file", async () => {
    const unsupported = await upload("video.mp4", Buffer.from("mp4")).expect(
      415,
    );
    expect(unsupported.body.error.code).toBe("unsupported_format");
    const corruptPng = await upload("foto.png", Buffer.from("png")).expect(422);
    expect(corruptPng.body.error.code).toBe("corrupt_file");
    const scanned = await upload("escaneado.pdf", makePdf("")).expect(422);
    expect(scanned.body.error.message).toContain("escaneado");
    const corrupt = await upload(
      "precios.xlsx",
      Buffer.from("not excel"),
    ).expect(422);
    expect(corrupt.body.error.code).toBe("corrupt_file");
    await request(app).post("/internal/knowledge/files").set(auth).expect(400);
  });

  it("supports public vs internal visibility, image uploads, and binary download", async () => {
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const uploadedImg = await upload("fachada.png", pngBytes).expect(201);
    expect(uploadedImg.body.file).toMatchObject({
      name: "fachada.png",
      format: "png",
      visibility: "public",
      hasFile: true,
      charCount: 0,
    });

    // Images cannot be marked internal (they have no text).
    await request(app)
      .patch(`/internal/knowledge/files/${uploadedImg.body.file.id}`)
      .set(auth)
      .send({ visibility: "internal" })
      .expect(400);

    const downloaded = await request(app)
      .get(`/internal/knowledge/files/${uploadedImg.body.file.id}/download`)
      .set(auth)
      .expect(200);
    expect(Buffer.compare(downloaded.body, pngBytes)).toBe(0);

    // PDFs default to internal, can be marked public with a description.
    const pdf = await upload("brochure.pdf", makePdf("Torre Sur")).expect(201);
    expect(pdf.body.file).toMatchObject({
      visibility: "internal",
      hasFile: true,
    });
    const updated = await request(app)
      .patch(`/internal/knowledge/files/${pdf.body.file.id}`)
      .set(auth)
      .send({ visibility: "public", description: "Brochure general" })
      .expect(200);
    expect(updated.body.file).toMatchObject({
      visibility: "public",
      hasFile: true,
      description: "Brochure general",
    });
  });

  it("enforces the per-file and per-company text limits", async () => {
    const tooLong = await upload(
      "largo.txt",
      Buffer.from("a".repeat(401)),
    ).expect(422);
    expect(tooLong.body.error.code).toBe("file_text_too_long");

    await upload("uno.txt", Buffer.from("a".repeat(350))).expect(201);
    const overTotal = await upload(
      "dos.txt",
      Buffer.from("b".repeat(300)),
    ).expect(422);
    expect(overTotal.body.error.code).toBe("company_text_limit");
    // Replacing a file only counts the new version.
    await upload("uno.txt", Buffer.from("c".repeat(390))).expect(200);
  });

  it("supports includeInPrompt=false on public files, excludes them from quotas and <knowledge>, and re-validates on re-inclusion or internal switch", async () => {
    // Rejects includeInPrompt=false on internal files (default or explicit).
    const rejectedDefault = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("includeInPrompt", "false")
      .attach("file", Buffer.from("interno"), "interno.txt")
      .expect(422);
    expect(rejectedDefault.body.error.code).toBe(
      "include_in_prompt_requires_public",
    );

    const rejectedExplicit = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("visibility", "internal")
      .field("includeInPrompt", "false")
      .attach("file", Buffer.from("interno"), "interno.txt")
      .expect(422);
    expect(rejectedExplicit.body.error.code).toBe(
      "include_in_prompt_requires_public",
    );

    // Upload an internal file taking 350 chars of the 600-char total quota.
    const internal = await upload(
      "precios.txt",
      Buffer.from("p".repeat(350)),
    ).expect(201);
    expect(internal.body.file.includeInPrompt).toBe(true);

    // Upload a public attach-only document exceeding both maxCharsPerFile (400) and remaining total quota (250).
    const longText = "B".repeat(500);
    const brochure = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("visibility", "public")
      .field("includeInPrompt", "false")
      .field("description", "Brochure comercial")
      .attach("file", await makeDocx([longText]), "Brochure.docx")
      .expect(201);
    expect(brochure.body.file).toMatchObject({
      name: "Brochure.docx",
      visibility: "public",
      includeInPrompt: false,
      charCount: 500,
    });

    // Empty/scanned public file with includeInPrompt=false also succeeds.
    const scanned = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("visibility", "public")
      .field("includeInPrompt", "false")
      .attach("file", makePdf(""), "Escaneado.pdf")
      .expect(201);
    expect(scanned.body.file).toMatchObject({
      visibility: "public",
      includeInPrompt: false,
      charCount: 0,
    });

    // Usage only counts prompt-included files (350 chars, not 350 + 500).
    const list = await request(app)
      .get("/internal/knowledge/files")
      .set(auth)
      .expect(200);
    expect(list.body.usage.usedChars).toBe(350);

    // Prompt preview excludes attach-only files from <knowledge> but keeps them in <sendable_files>.
    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.knowledge.documents).toEqual([
      { path: "precios.txt", chars: 350 },
    ]);
    expect(preview.body.system).toContain('<document path="precios.txt"');
    expect(preview.body.system).not.toContain('<document path="Brochure.docx"');
    expect(preview.body.system).toContain("<sendable_files>");
    expect(preview.body.system).toContain(
      `<file id="${brochure.body.file.id}" path="Brochure.docx" format="docx" description="Brochure comercial" />`,
    );

    // Replacing by same name preserves includeInPrompt=false even when the UI sends the
    // active tab's visibility=public + includeInPrompt=true (still bypasses limits).
    const replacedByName = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("visibility", "public")
      .field("includeInPrompt", "true")
      .attach("file", await makeDocx(["C".repeat(520)]), "brochure.docx")
      .expect(200);
    expect(replacedByName.body).toMatchObject({
      replaced: true,
      file: {
        id: brochure.body.file.id,
        visibility: "public",
        includeInPrompt: false,
        charCount: 520,
      },
    });

    // Conversely, replacing a public prompt-included file while the attach-only tab sends
    // visibility=public + includeInPrompt=false preserves includeInPrompt=true.
    const catalog = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("visibility", "public")
      .field("includeInPrompt", "true")
      .attach("file", Buffer.from("C".repeat(100)), "Catalogo.txt")
      .expect(201);
    const replacedCatalog = await request(app)
      .post("/internal/knowledge/files")
      .set(auth)
      .field("visibility", "public")
      .field("includeInPrompt", "false")
      .attach("file", Buffer.from("C".repeat(120)), "catalogo.txt")
      .expect(200);
    expect(replacedCatalog.body).toMatchObject({
      replaced: true,
      file: {
        id: catalog.body.file.id,
        visibility: "public",
        includeInPrompt: true,
        charCount: 120,
      },
    });
    await request(app)
      .delete(`/internal/knowledge/files/${catalog.body.file.id}`)
      .set(auth)
      .expect(204);

    // Replacing via PUT /:id preserves includeInPrompt=false (still bypasses limits).
    const replacedById = await request(app)
      .put(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .attach("file", await makeDocx(["D".repeat(450)]), "Brochure-v2.docx")
      .expect(200);
    expect(replacedById.body.file).toMatchObject({
      id: brochure.body.file.id,
      name: "Brochure-v2.docx",
      visibility: "public",
      includeInPrompt: false,
      charCount: 450,
    });

    // Re-enabling includeInPrompt on the 450-char file fails maxCharsPerFile (400).
    const reenableTooLong = await request(app)
      .patch(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .send({ includeInPrompt: true })
      .expect(422);
    expect(reenableTooLong.body.error.code).toBe("file_text_too_long");

    // Switching public -> internal on the 450-char file also forces includeInPrompt=true and fails maxCharsPerFile.
    const internalTooLong = await request(app)
      .patch(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .send({ visibility: "internal" })
      .expect(422);
    expect(internalTooLong.body.error.code).toBe("file_text_too_long");

    // Replace with a 300-char file: fits per-file (400) but 350 + 300 = 650 > maxCharsTotal (600).
    await request(app)
      .put(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .attach("file", await makeDocx(["E".repeat(300)]), "Brochure-v3.docx")
      .expect(200);
    const overTotalDirect = await request(app)
      .patch(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .send({ includeInPrompt: true })
      .expect(422);
    expect(overTotalDirect.body.error.code).toBe("company_text_limit");
    const overTotalInternal = await request(app)
      .patch(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .send({ visibility: "internal" })
      .expect(422);
    expect(overTotalInternal.body.error.code).toBe("company_text_limit");

    // Explicit visibility=internal + includeInPrompt=false is rejected.
    const invalidCombo = await request(app)
      .patch(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .send({ visibility: "internal", includeInPrompt: false })
      .expect(400);
    expect(invalidCombo.body.error.code).toBe(
      "include_in_prompt_requires_public",
    );

    // Replace with a 200-char file (350 + 200 = 550 <= 600): switching public -> internal forces includeInPrompt=true.
    await request(app)
      .put(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .attach("file", await makeDocx(["F".repeat(200)]), "Brochure-v4.docx")
      .expect(200);
    const nowInternal = await request(app)
      .patch(`/internal/knowledge/files/${brochure.body.file.id}`)
      .set(auth)
      .send({ visibility: "internal" })
      .expect(200);
    expect(nowInternal.body.file).toMatchObject({
      visibility: "internal",
      includeInPrompt: true,
    });

    // Now usage is 350 + 200 = 550.
    const listAfter = await request(app)
      .get("/internal/knowledge/files")
      .set(auth)
      .expect(200);
    expect(listAfter.body.usage.usedChars).toBe(550);

    // Excluding an internal file via PATCH is rejected.
    const excludeInternal = await request(app)
      .patch(`/internal/knowledge/files/${internal.body.file.id}`)
      .set(auth)
      .send({ includeInPrompt: false })
      .expect(400);
    expect(excludeInternal.body.error.code).toBe(
      "include_in_prompt_requires_public",
    );
  });

  it("enforces the per-file size limit", async () => {
    const response = await upload(
      "grande.txt",
      Buffer.alloc(200_001, "a"),
    ).expect(413);
    expect(response.body.error.code).toBe("file_too_large");
  });

  it("deletes a file, never another company's", async () => {
    const created = await upload("borrar.txt", Buffer.from("borrar")).expect(
      201,
    );
    await request(app)
      .delete(`/internal/knowledge/files/${created.body.file.id}`)
      .set(auth)
      .expect(204);
    const foreign = await db.knowledgeFile.findFirstOrThrow({
      where: { name: "ajeno.txt" },
    });
    await request(app)
      .delete(`/internal/knowledge/files/${foreign.id}`)
      .set(auth)
      .expect(404);
    await request(app)
      .get(`/internal/knowledge/files/${foreign.id}`)
      .set(auth)
      .expect(404);
  });
});
