import { Router } from "express";
import type { AppContext } from "../../context.js";
import { createKnowledgeDocumentController } from "./create-knowledge-document.controller.js";
import { createKnowledgeFolderController } from "./create-knowledge-folder.controller.js";
import { createKnowledgeSpreadsheetController } from "./create-knowledge-spreadsheet.controller.js";
import { deleteKnowledgeFileController } from "./delete-knowledge-file.controller.js";
import { deleteKnowledgeFolderController } from "./delete-knowledge-folder.controller.js";
import { downloadKnowledgeFileController } from "./download-knowledge-file.controller.js";
import { getKnowledgeFileController } from "./get-knowledge-file.controller.js";
import { getKnowledgeWorkbookController } from "./get-knowledge-workbook.controller.js";
import { listKnowledgeFilesController } from "./list-knowledge-files.controller.js";
import { replaceKnowledgeFileController } from "./replace-knowledge-file.controller.js";
import { saveKnowledgeSpreadsheetController } from "./save-knowledge-spreadsheet.controller.js";
import { updateKnowledgeDocumentController } from "./update-knowledge-document.controller.js";
import { updateKnowledgeFileController } from "./update-knowledge-file.controller.js";
import { updateKnowledgeFolderController } from "./update-knowledge-folder.controller.js";
import { singleFileUpload } from "./upload-middleware.js";
import { uploadKnowledgeFileController } from "./upload-knowledge-file.controller.js";

export function knowledgeRoutes(ctx: AppContext): Router {
  const router = Router();
  router.get("/files", listKnowledgeFilesController(ctx));
  router.get("/files/:id", getKnowledgeFileController(ctx));
  router.get("/files/:id/download", downloadKnowledgeFileController(ctx));
  router.get("/files/:id/workbook", getKnowledgeWorkbookController(ctx));
  router.post("/files", singleFileUpload, uploadKnowledgeFileController(ctx));
  router.put(
    "/files/:id",
    singleFileUpload,
    replaceKnowledgeFileController(ctx),
  );
  router.put(
    "/files/:id/spreadsheet",
    singleFileUpload,
    saveKnowledgeSpreadsheetController(ctx),
  );
  router.patch("/files/:id", updateKnowledgeFileController(ctx));
  router.delete("/files/:id", deleteKnowledgeFileController(ctx));
  router.post("/documents", createKnowledgeDocumentController(ctx));
  router.put("/documents/:id", updateKnowledgeDocumentController(ctx));
  router.post(
    "/spreadsheets",
    singleFileUpload,
    createKnowledgeSpreadsheetController(ctx),
  );
  router.post("/folders", createKnowledgeFolderController(ctx));
  router.patch("/folders/:id", updateKnowledgeFolderController(ctx));
  router.delete("/folders/:id", deleteKnowledgeFolderController(ctx));
  return router;
}
