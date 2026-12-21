import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { makePdf } from "../support/file-fixtures.js";
import {
  createCompany,
  createTestContext,
  resetDb,
  testDb,
} from "../support/harness.js";

const db = testDb();
let app: ReturnType<typeof createApp>;
let companyId: string;
let otherCompanyId: string;
let foreignFolderId: string;
let foreignMdFileId: string;
const auth = { Authorization: "Bearer dev:operador@test.com" };
const limits = {
  maxFileBytes: 5_000,
  maxCharsPerFile: 400,
  maxCharsTotal: 600,
};

beforeEach(async () => {
  await resetDb();
  companyId = (
    await createCompany(db, {
      slug: "altamira",
      config: { knowledge: limits },
    })
  ).id;
  otherCompanyId = (await createCompany(db, { slug: "otra" })).id;
  await db.operator.create({
    data: { email: "operador@test.com", companyId },
  });
  foreignFolderId = (
    await db.knowledgeFolder.create({
      data: { companyId: otherCompanyId, name: "Ajena", nameKey: "ajena" },
    })
  ).id;
  foreignMdFileId = (
    await db.knowledgeFile.create({
      data: {
        companyId: otherCompanyId,
        folderId: foreignFolderId,
        name: "ajeno.md",
        nameKey: "ajeno.md",
        format: "md",
        mimeType: "text/markdown",
        sizeBytes: 12,
        sha256: "x",
        text: "# Ajeno\nHola",
        charCount: 12,
      },
    })
  ).id;
  app = createApp(createTestContext());
});

const createDoc = (body: object) =>
  request(app).post("/internal/knowledge/documents").set(auth).send(body);

const updateDoc = (id: string, body: object) =>
  request(app).put(`/internal/knowledge/documents/${id}`).set(auth).send(body);

const createFolder = (name: string, parentId: string | null = null) =>
  request(app)
    .post("/internal/knowledge/folders")
    .set(auth)
    .send({ name, parentId });

const upload = (name: string, data: Buffer, folderId?: string | null) => {
  const req = request(app).post("/internal/knowledge/files").set(auth);
  if (folderId) req.field("folderId", folderId);
  return req.attach("file", data, name);
};

describe("knowledge markdown documents", () => {
  it("creates a .md document at the root with defaults, downloadable UTF-8 bytes, and prompt usage", async () => {
    const content = "# Preguntas frecuentes\r\n\r\nEntrega estimada: 2027.  ";
    const created = await createDoc({
      name: "  Preguntas frecuentes  ",
      content,
      description: "  FAQ general  ",
    }).expect(201);

    const expectedText = "# Preguntas frecuentes\n\nEntrega estimada: 2027.";
    expect(created.body.file).toMatchObject({
      folderId: null,
      name: "Preguntas frecuentes.md",
      format: "md",
      formatLabel: "Markdown",
      mimeType: "text/markdown",
      sizeBytes: Buffer.byteLength(expectedText, "utf8"),
      charCount: expectedText.length,
      visibility: "internal",
      includeInPrompt: true,
      hasFile: true,
      description: "FAQ general",
      uploadedBy: "operador@test.com",
    });

    const detail = await request(app)
      .get(`/internal/knowledge/files/${created.body.file.id}`)
      .set(auth)
      .expect(200);
    expect(detail.body.file.text).toBe(expectedText);

    const downloaded = await request(app)
      .get(`/internal/knowledge/files/${created.body.file.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloaded.headers["content-type"]).toContain("text/markdown");
    expect(downloaded.text).toBe(expectedText);

    const list = await request(app)
      .get("/internal/knowledge/files")
      .set(auth)
      .expect(200);
    expect(list.body.usage.usedChars).toBe(expectedText.length);
  });

  it("creates a .md document in a nested folder and includes it in the prompt with its folder path", async () => {
    const proyectos = (await createFolder("Proyectos").expect(201)).body.folder;
    const libertad = (
      await createFolder("Altamira Libertad", proyectos.id).expect(201)
    ).body.folder;

    const created = await createDoc({
      name: "Contexto",
      folderId: libertad.id,
      content: "## Ubicación\nSobre Av. Libertad, a 3 cuadras de la rambla.",
    }).expect(201);

    expect(created.body.file).toMatchObject({
      folderId: libertad.id,
      name: "Contexto.md",
    });

    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.knowledge.documents).toEqual([
      {
        path: "Proyectos / Altamira Libertad / Contexto.md",
        chars: created.body.file.charCount,
      },
    ]);
    expect(preview.body.system).toContain(
      '<document path="Proyectos / Altamira Libertad / Contexto.md"',
    );
    expect(preview.body.system).toContain(
      "Sobre Av. Libertad, a 3 cuadras de la rambla.",
    );
  });

  it("keeps explicit .md and .markdown extensions without double-appending .md", async () => {
    const withMd = await createDoc({
      name: "Notas.MD",
      content: "Contenido uno",
    }).expect(201);
    expect(withMd.body.file.name).toBe("Notas.MD");

    const withMarkdown = await createDoc({
      name: "Guia.Markdown",
      content: "Contenido dos",
    }).expect(201);
    expect(withMarkdown.body.file.name).toBe("Guia.Markdown");

    // Rejects invalid names: blank, slash, or exceeding 200 chars after appending .md.
    const blank = await createDoc({ name: "   ", content: "x" }).expect(400);
    expect(blank.body.error.code).toBe("invalid_name");
    const slash = await createDoc({ name: "a/b", content: "x" }).expect(400);
    expect(slash.body.error.code).toBe("invalid_name");
    const tooLong = await createDoc({
      name: "a".repeat(198),
      content: "x",
    }).expect(400);
    expect(tooLong.body.error.code).toBe("invalid_name");
  });

  it("returns 409 name_taken on collision in the same folder without overwriting, and allows the same name in another folder", async () => {
    const folder = (await createFolder("Altamira Libertad").expect(201)).body
      .folder;
    const first = await createDoc({
      name: "Contexto",
      content: "Versión original",
    }).expect(201);

    const clash = await createDoc({
      name: "contexto.md",
      content: "No debe pisar",
    }).expect(409);
    expect(clash.body.error.code).toBe("name_taken");

    // Original content stays intact.
    const stored = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: first.body.file.id },
    });
    expect(stored.text).toBe("Versión original");

    // Same name in another folder succeeds.
    const inFolder = await createDoc({
      name: "Contexto",
      folderId: folder.id,
      content: "Versión en carpeta",
    }).expect(201);
    expect(inFolder.body.file).toMatchObject({
      folderId: folder.id,
      name: "Contexto.md",
    });
  });

  it("edits an authored .md document and an uploaded .md/.markdown file, updating content, binary, updatedAt, prompt, name, and description", async () => {
    const authored = (
      await createDoc({
        name: "Politicas",
        content: "Versión inicial",
        description: "Desc inicial",
      }).expect(201)
    ).body.file;
    const beforeRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: authored.id },
    });

    // Wait briefly so updatedAt visibly advances.
    await new Promise((resolve) => setTimeout(resolve, 15));

    const edited = await updateDoc(authored.id, {
      content: "# Políticas actualizadas\n\nSe acepta seña del 10%.",
      name: "Politicas Comerciales",
      description: "Desc actualizada",
    }).expect(200);

    const expectedUpdated =
      "# Políticas actualizadas\n\nSe acepta seña del 10%.";
    expect(edited.body.file).toMatchObject({
      id: authored.id,
      name: "Politicas Comerciales.md",
      charCount: expectedUpdated.length,
      sizeBytes: Buffer.byteLength(expectedUpdated, "utf8"),
      description: "Desc actualizada",
    });
    expect(new Date(edited.body.file.updatedAt).getTime()).toBeGreaterThan(
      beforeRow.updatedAt.getTime(),
    );

    const afterRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: authored.id },
    });
    expect(afterRow.storagePath).toBeTruthy();
    expect(afterRow.storagePath).not.toBe(beforeRow.storagePath);

    // Downloadable binary reflects the new content.
    const downloaded = await request(app)
      .get(`/internal/knowledge/files/${authored.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloaded.text).toBe(expectedUpdated);

    // Prompt preview reflects the updated name and content.
    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).toContain(
      '<document path="Politicas Comerciales.md"',
    );
    expect(preview.body.system).toContain("Se acepta seña del 10%.");

    // Omitting description preserves it; passing null clears it.
    const keptDesc = await updateDoc(authored.id, {
      content: "Texto 2",
    }).expect(200);
    expect(keptDesc.body.file.description).toBe("Desc actualizada");

    const clearedDesc = await updateDoc(authored.id, {
      content: "Texto 3",
      description: null,
    }).expect(200);
    expect(clearedDesc.body.file.description).toBeNull();

    // Uploaded .markdown file can also be edited and keeps its .markdown extension on rename.
    const uploaded = (
      await upload("manual.markdown", Buffer.from("# Manual v1")).expect(201)
    ).body.file;
    const editedUpload = await updateDoc(uploaded.id, {
      content: "# Manual v2\nMás detalle.",
      name: "Manual Ventas",
    }).expect(200);
    expect(editedUpload.body.file).toMatchObject({
      id: uploaded.id,
      name: "Manual Ventas.markdown",
      format: "md",
      charCount: "# Manual v2\nMás detalle.".length,
    });

    // Renaming onto an existing name in the same folder fails with 409 name_taken.
    const another = (
      await createDoc({ name: "Otro", content: "Otro texto" }).expect(201)
    ).body.file;
    const clash = await updateDoc(another.id, {
      content: "Nuevo texto",
      name: "politicas comerciales",
    }).expect(409);
    expect(clash.body.error.code).toBe("name_taken");
  });

  it("rejects editing non-Markdown files with 400 not_markdown_document", async () => {
    const txt = (await upload("notas.txt", Buffer.from("Hola")).expect(201))
      .body.file;
    const pdf = (await upload("lista.pdf", makePdf("Precios")).expect(201)).body
      .file;

    const txtRes = await updateDoc(txt.id, { content: "Nuevo" }).expect(400);
    expect(txtRes.body.error.code).toBe("not_markdown_document");

    const pdfRes = await updateDoc(pdf.id, { content: "Nuevo" }).expect(400);
    expect(pdfRes.body.error.code).toBe("not_markdown_document");
  });

  it("enforces empty text, byte size, per-file and per-company char limits, and exempts attach-only public docs", async () => {
    const emptyCreate = await createDoc({
      name: "Vacio",
      content: "   \n\r\n  ",
    }).expect(422);
    expect(emptyCreate.body.error.code).toBe("empty_text");

    const internalAttachOnly = await createDoc({
      name: "Interno",
      content: "Texto",
      includeInPrompt: false,
    }).expect(422);
    expect(internalAttachOnly.body.error.code).toBe(
      "include_in_prompt_requires_public",
    );

    const tooLargeBytes = await createDoc({
      name: "Pesado",
      content: "a".repeat(5_001),
      visibility: "public",
      includeInPrompt: false,
    }).expect(413);
    expect(tooLargeBytes.body.error.code).toBe("file_too_large");

    const tooLongPerFile = await createDoc({
      name: "Largo",
      content: "a".repeat(401),
    }).expect(422);
    expect(tooLongPerFile.body.error.code).toBe("file_text_too_long");

    const doc1 = (
      await createDoc({ name: "Uno", content: "a".repeat(350) }).expect(201)
    ).body.file;

    const overTotalCreate = await createDoc({
      name: "Dos",
      content: "b".repeat(300),
    }).expect(422);
    expect(overTotalCreate.body.error.code).toBe("company_text_limit");

    const doc2 = (
      await createDoc({ name: "Dos", content: "b".repeat(200) }).expect(201)
    ).body.file;

    // Editing doc2 to 260 chars exceeds maxCharsTotal (350 + 260 = 610 > 600).
    const overTotalEdit = await updateDoc(doc2.id, {
      content: "b".repeat(260),
    }).expect(422);
    expect(overTotalEdit.body.error.code).toBe("company_text_limit");

    // Editing doc1 to 401 chars exceeds maxCharsPerFile (400).
    const overFileEdit = await updateDoc(doc1.id, {
      content: "a".repeat(401),
    }).expect(422);
    expect(overFileEdit.body.error.code).toBe("file_text_too_long");

    // Editing doc1 to empty fails with 422 empty_text.
    const emptyEdit = await updateDoc(doc1.id, { content: "  \n " }).expect(
      422,
    );
    expect(emptyEdit.body.error.code).toBe("empty_text");

    // Editing doc2 to 250 chars fits exactly (350 + 250 = 600).
    await updateDoc(doc2.id, { content: "b".repeat(250) }).expect(200);

    // Creating and editing an attach-only public .md bypasses prompt char limits and does not add to usedChars.
    const attachOnly = (
      await createDoc({
        name: "Guia Larga",
        content: "x".repeat(500),
        visibility: "public",
        includeInPrompt: false,
        description: "Guía para enviar",
      }).expect(201)
    ).body.file;
    expect(attachOnly).toMatchObject({
      visibility: "public",
      includeInPrompt: false,
      charCount: 500,
    });

    const editedAttachOnly = await updateDoc(attachOnly.id, {
      content: "y".repeat(650),
    }).expect(200);
    expect(editedAttachOnly.body.file).toMatchObject({
      visibility: "public",
      includeInPrompt: false,
      charCount: 650,
    });

    const list = await request(app)
      .get("/internal/knowledge/files")
      .set(auth)
      .expect(200);
    expect(list.body.usage.usedChars).toBe(600);

    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).not.toContain('<document path="Guia Larga.md"');
    expect(preview.body.system).toContain(
      `<file id="${attachOnly.id}" path="Guia Larga.md" format="md" description="Guía para enviar" />`,
    );
  });

  it("enforces company isolation on create (folderId) and update", async () => {
    await createDoc({
      name: "Intruso",
      folderId: foreignFolderId,
      content: "No permitido",
    }).expect(404);

    await updateDoc(foreignMdFileId, {
      content: "Sobrescrito",
    }).expect(404);

    const foreign = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: foreignMdFileId },
    });
    expect(foreign.text).toBe("# Ajeno\nHola");
  });

  it("accepts Markdown documents larger than the default 100kb JSON body limit when company limits allow", async () => {
    const bigCompany = await createCompany(db, { slug: "grande" });
    await db.operator.create({
      data: { email: "grande@test.com", companyId: bigCompany.id },
    });
    const bigContent = "á".repeat(60_000);
    const created = await request(app)
      .post("/internal/knowledge/documents")
      .set({ Authorization: "Bearer dev:grande@test.com" })
      .send({
        name: "Catalogo Completo",
        content: bigContent,
      })
      .expect(201);
    expect(created.body.file).toMatchObject({
      name: "Catalogo Completo.md",
      charCount: 60_000,
      sizeBytes: Buffer.byteLength(bigContent, "utf8"),
    });

    const updatedContent = "é".repeat(60_000);
    const updated = await request(app)
      .put(`/internal/knowledge/documents/${created.body.file.id}`)
      .set({ Authorization: "Bearer dev:grande@test.com" })
      .send({ content: updatedContent })
      .expect(200);
    expect(updated.body.file).toMatchObject({
      charCount: 60_000,
      sizeBytes: Buffer.byteLength(updatedContent, "utf8"),
    });
  });
});
