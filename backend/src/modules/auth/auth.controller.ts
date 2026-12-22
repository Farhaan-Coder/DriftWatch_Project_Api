import type { CookieOptions, NextFunction, Request, Response } from "express";
import type { Env } from "../../config/env";
import { AppError } from "../../utils/errors";
import { REFRESH_TOKEN_TTL_SECONDS } from "../../utils/jwt";
import { sendSuccess } from "../../utils/response";
import type { LoginInput, OAuthCallbackQuery, RegisterInput } from "./auth.schema";
import type { createAuthService } from "./auth.service";

export const REFRESH_COOKIE_NAME = "refreshToken";
export const OAUTH_STATE_COOKIE_NAME = "oauth_state";
export const GOOGLE_OAUTH_STATE_COOKIE_NAME = "google_oauth_state";
export const GOOGLE_OAUTH_VERIFIER_COOKIE_NAME = "google_oauth_verifier";

export const REFRESH_COOKIE_CLEAR_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/api/v1/auth",
};

export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  ...REFRESH_COOKIE_CLEAR_OPTIONS,
  maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
};

function oauthStateCookieOptions(path: string, includeMaxAge = false): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path,
    ...(includeMaxAge ? { maxAge: 10 * 60 * 1000 } : {}),
  };
}

export const OAUTH_STATE_COOKIE_CLEAR_OPTIONS: CookieOptions = oauthStateCookieOptions(
  "/api/v1/auth/github",
);

export const OAUTH_STATE_COOKIE_OPTIONS: CookieOptions = oauthStateCookieOptions(
  "/api/v1/auth/github",
  true,
);

export const GOOGLE_OAUTH_STATE_COOKIE_CLEAR_OPTIONS: CookieOptions = oauthStateCookieOptions(
  "/api/v1/auth/google",
);

export const GOOGLE_OAUTH_STATE_COOKIE_OPTIONS: CookieOptions = oauthStateCookieOptions(
  "/api/v1/auth/google",
  true,
);

type AuthService = ReturnType<typeof createAuthService>;

function parseCallbackOrRedirect(
  res: Response,
  clientUrl: string,
): { code: string; state: string } | null {
  const query = (res.locals.validated as { query: OAuthCallbackQuery }).query;
  if (query.error) {
    const reason = query.error === "access_denied" ? "cancelled" : "failed";
    res.redirect(302, `${clientUrl}/login?oauth_error=${reason}`);
    return null;
  }

  if (!query.code || !query.state) {
    throw new AppError(400, "VALIDATION_ERROR", "Authorization code and state are required");
  }

  return { code: query.code, state: query.state };
}

export function createAuthController(authService: AuthService, env: Env) {
  return {
    register: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const result = await authService.register(
          req.body as RegisterInput,
          req.get("user-agent"),
        );
        res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, REFRESH_COOKIE_OPTIONS);
        sendSuccess(
          res,
          { accessToken: result.accessToken, user: result.user },
          201,
        );
      } catch (err) {
        next(err);
      }
    },

    login: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const result = await authService.login(
          req.body as LoginInput,
          req.get("user-agent"),
        );
        res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, REFRESH_COOKIE_OPTIONS);
        sendSuccess(res, { accessToken: result.accessToken, user: result.user });
      } catch (err) {
        next(err);
      }
    },

    refresh: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
        const result = await authService.refresh(rawCookie, req.get("user-agent"));
        res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, REFRESH_COOKIE_OPTIONS);
        sendSuccess(res, { accessToken: result.accessToken, user: result.user });
      } catch (err) {
        res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_CLEAR_OPTIONS);
        next(err);
      }
    },

    logout: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
        await authService.logout(rawCookie);
        res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_CLEAR_OPTIONS);
        sendSuccess(res, { loggedOut: true });
      } catch (err) {
        next(err);
      }
    },

    providers: (_req: Request, res: Response): void => {
      sendSuccess(res, authService.getProviders());
    },

    githubStart: (_req: Request, res: Response, next: NextFunction): void => {
      try {
        const { url, state } = authService.buildGitHubAuthorizeUrl();
        res.cookie(OAUTH_STATE_COOKIE_NAME, state, OAUTH_STATE_COOKIE_OPTIONS);
        res.redirect(302, url);
      } catch (err) {
        next(err);
      }
    },

    githubCallback: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const expectedState = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as string | undefined;
        res.clearCookie(OAUTH_STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_CLEAR_OPTIONS);

        const callback = parseCallbackOrRedirect(res, env.CLIENT_URL);
        if (!callback) return;

        const result = await authService.completeGitHubOAuth(
          callback.code,
          callback.state,
          expectedState,
          req.get("user-agent"),
        );

        // Set SameSite=Strict refresh cookie on the 302 redirect back to same-origin CLIENT_URL.
        res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, REFRESH_COOKIE_OPTIONS);
        res.redirect(302, `${env.CLIENT_URL}/dashboard`);
      } catch (err) {
        next(err);
      }
    },

    googleStart: (_req: Request, res: Response, next: NextFunction): void => {
      try {
        const { url, state, codeVerifier } = authService.buildGoogleAuthorizeUrl();
        res.cookie(GOOGLE_OAUTH_STATE_COOKIE_NAME, state, GOOGLE_OAUTH_STATE_COOKIE_OPTIONS);
        res.cookie(
          GOOGLE_OAUTH_VERIFIER_COOKIE_NAME,
          codeVerifier,
          GOOGLE_OAUTH_STATE_COOKIE_OPTIONS,
        );
        res.redirect(302, url);
      } catch (err) {
        next(err);
      }
    },

    googleCallback: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const expectedState = req.cookies?.[GOOGLE_OAUTH_STATE_COOKIE_NAME] as string | undefined;
        const codeVerifier = req.cookies?.[GOOGLE_OAUTH_VERIFIER_COOKIE_NAME] as string | undefined;
        res.clearCookie(GOOGLE_OAUTH_STATE_COOKIE_NAME, GOOGLE_OAUTH_STATE_COOKIE_CLEAR_OPTIONS);
        res.clearCookie(GOOGLE_OAUTH_VERIFIER_COOKIE_NAME, GOOGLE_OAUTH_STATE_COOKIE_CLEAR_OPTIONS);

        const callback = parseCallbackOrRedirect(res, env.CLIENT_URL);
        if (!callback) return;

        const result = await authService.completeGoogleOAuth(
          callback.code,
          callback.state,
          expectedState,
          req.get("user-agent"),
          codeVerifier,
        );

        // Set SameSite=Strict refresh cookie on the 302 redirect back to same-origin CLIENT_URL.
        res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, REFRESH_COOKIE_OPTIONS);
        res.redirect(302, `${env.CLIENT_URL}/dashboard`);
      } catch (err) {
        next(err);
      }
    },
  };
}
