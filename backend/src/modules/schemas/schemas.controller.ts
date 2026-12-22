import type { NextFunction, Request, Response } from "express";
import { sendSuccess } from "../../utils/response";
import type { SchemaActionBody } from "./schemas.schema";
import type { createSchemasService } from "./schemas.service";

export function createSchemasController(
  service: ReturnType<typeof createSchemasService>,
) {
  return {
    async list(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        const versions = await service.listSchemas(req.user!.id, String(req.params.id));
        sendSuccess(res, versions);
      } catch (err) {
        next(err);
      }
    },

    async action(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        const body = req.body as SchemaActionBody;
        const version = await service.executeAction(
          req.user!.id,
          String(req.params.id),
          body,
        );
        sendSuccess(res, version, 201);
      } catch (err) {
        next(err);
      }
    },
  };
}
