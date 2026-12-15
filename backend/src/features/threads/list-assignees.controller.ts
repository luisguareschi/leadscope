import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { listAssignees } from "./list-assignees.service.js";

export function listAssigneesController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("listThreadAssignees", {
    summary: "Listar operadores disponibles para asignar conversaciones",
    handler: async (req) => {
      const { companyId, operatorId } = companyAccessOf(req);
      return listAssignees(ctx, companyId, operatorId);
    },
  });
}
