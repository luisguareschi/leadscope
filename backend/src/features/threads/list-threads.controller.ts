import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { listThreads } from "./list-threads.service.js";
import { ASSIGNEE_FILTERS, BOT_FILTERS } from "./thread-dto.js";

const querySchema = z.object({
  stage: z
    .string()
    .trim()
    .max(40)
    .regex(/^all$|^[a-zA-Z][a-zA-Z0-9_]*$/, "Etapa no válida.")
    .default("all"),
  bot: z.enum(BOT_FILTERS).default("all"),
  assignee: z.enum(ASSIGNEE_FILTERS).default("all"),
  search: z.string().max(100).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function listThreadsController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("listThreads", {
    summary: "Listar conversaciones de la empresa",
    query: querySchema,
    handler: async (req) => {
      const { companyId, operatorId } = companyAccessOf(req);
      return listThreads(
        ctx,
        companyId,
        operatorId,
        parseInput(querySchema, req.query),
      );
    },
  });
}
