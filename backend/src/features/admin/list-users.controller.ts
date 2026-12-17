import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { listUsersQuerySchema } from "./admin-params.js";
import { listAdminUsers } from "./list-users.service.js";

export function listUsersController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const query = parseInput(listUsersQuerySchema, req.query);
    res.json({ users: await listAdminUsers(ctx, query) });
  };
}
