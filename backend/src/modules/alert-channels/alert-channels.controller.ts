import type { NextFunction, Request, Response } from "express";
import type { Env } from "../../config/env";
import { AppError } from "../../utils/errors";
import { sendSuccess } from "../../utils/response";
import type {
  AlertChannelIdParam,
  CreateAlertChannelInput,
  VerifyChannelBody,
  VerifyChannelQuery,
} from "./alert-channels.schema";
import type { createAlertChannelsService } from "./alert-channels.service";

type AlertChannelsService = ReturnType<typeof createAlertChannelsService>;

export function createAlertChannelsController(
  alertChannelsService: AlertChannelsService,
  env: Env,
) {
  function requireReqUser(req: Request) {
    if (!req.user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    }
    return req.user;
  }

  return {
    list: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const channels = await alertChannelsService.listChannels(user.id);
        sendSuccess(res, channels);
      } catch (err) {
        next(err);
      }
    },

    create: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const created = await alertChannelsService.createChannel(
          user.id,
          req.body as CreateAlertChannelInput,
        );
        sendSuccess(res, created, 201);
      } catch (err) {
        next(err);
      }
    },

    remove: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: AlertChannelIdParam }).params;
        const result = await alertChannelsService.deleteChannel(user.id, id);
        sendSuccess(res, result);
      } catch (err) {
        next(err);
      }
    },

    verifyByQuery: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const { token } = (res.locals.validated as { query: VerifyChannelQuery }).query;
        const channel = await alertChannelsService.verifyChannelToken(token);
        if (req.accepts("html") && !req.accepts("json")) {
          res.redirect(302, `${env.CLIENT_URL}/settings?channel_verified=1`);
          return;
        }
        sendSuccess(res, channel);
      } catch (err) {
        next(err);
      }
    },

    verifyByBody: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: AlertChannelIdParam }).params;
        const { token } = req.body as VerifyChannelBody;
        const channel = await alertChannelsService.verifyChannelToken(token, id, user.id);
        sendSuccess(res, channel);
      } catch (err) {
        next(err);
      }
    },

    resendVerification: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: AlertChannelIdParam }).params;
        const result = await alertChannelsService.resendVerification(user.id, id);
        sendSuccess(res, result);
      } catch (err) {
        next(err);
      }
    },
  };
}
