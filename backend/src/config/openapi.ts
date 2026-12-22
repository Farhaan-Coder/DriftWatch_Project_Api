const errorResponse = {
  type: "object",
  properties: {
    success: { type: "boolean", example: false },
    error: {
      type: "object",
      properties: {
        code: { type: "string", example: "VALIDATION_ERROR" },
        message: { type: "string", example: "Validation failed" },
        fields: {
          type: "object",
          additionalProperties: {
            type: "array",
            items: { type: "string" },
          },
        },
      },
      required: ["code", "message"],
    },
  },
  required: ["success", "error"],
} as const;

const publicUserSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string", example: "Alex Rivera" },
    email: { type: "string", format: "email", example: "alex@example.com" },
    githubConnected: { type: "boolean", example: false },
    googleConnected: { type: "boolean", example: false },
    createdAt: { type: "string", format: "date-time" },
  },
  required: ["id", "name", "email", "githubConnected", "googleConnected", "createdAt"],
} as const;

const authResponse = {
  description:
    "Issues a 15-minute access JWT in the JSON body and sets a 7-day HttpOnly; Secure; SameSite=Strict refreshToken cookie.",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          data: {
            type: "object",
            properties: {
              accessToken: { type: "string" },
              user: publicUserSchema,
            },
            required: ["accessToken", "user"],
          },
        },
      },
    },
  },
} as const;

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "DriftWatch API",
    version: "1.0.0",
    description:
      "REST API for DriftWatch — API availability, latency, and JSON schema drift monitoring.",
  },
  servers: [{ url: "/api/v1", description: "Version 1 API" }],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
      RefreshCookie: {
        type: "apiKey",
        in: "cookie",
        name: "refreshToken",
      },
    },
    schemas: {
      ErrorResponse: errorResponse,
      PublicUser: publicUserSchema,
    },
  },
  paths: {
    "/health": {
      get: {
        tags: ["System"],
        summary: "Liveness probe",
        servers: [{ url: "/" }],
        responses: {
          "200": { description: "API process is alive" },
        },
      },
    },
    "/ready": {
      get: {
        tags: ["System"],
        summary: "Readiness probe (PostgreSQL & Redis)",
        servers: [{ url: "/" }],
        responses: {
          "200": { description: "Database and Redis are reachable" },
          "503": { description: "One or more dependencies are unavailable" },
        },
      },
    },
    "/auth/register": {
      post: {
        tags: ["Auth"],
        summary: "Register a new account",
        description:
          "Hashes the password with bcrypt (cost 12), creates a session, and sets the HttpOnly refresh cookie.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "email", "password"],
                properties: {
                  name: { type: "string", minLength: 2, maxLength: 100, example: "Alex Rivera" },
                  email: { type: "string", format: "email", example: "alex@example.com" },
                  password: { type: "string", minLength: 8, maxLength: 128, example: "StrongPass123!" },
                },
              },
            },
          },
        },
        responses: {
          "201": authResponse,
          "400": { description: "Validation failed", content: { "application/json": { schema: errorResponse } } },
          "409": { description: "Email already registered", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Sign in with email and password",
        description:
          "Locks the account for 15 minutes after 5 consecutive failed login attempts.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email", example: "alex@example.com" },
                  password: { type: "string", example: "StrongPass123!" },
                },
              },
            },
          },
        },
        responses: {
          "200": authResponse,
          "401": { description: "Invalid credentials", content: { "application/json": { schema: errorResponse } } },
          "403": { description: "Account temporarily locked", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/auth/refresh": {
      post: {
        tags: ["Auth"],
        summary: "Rotate refresh token and issue a new access token",
        description:
          "Validates the SHA-256 hashed refreshToken cookie, rotates it, and revokes the entire session family on token reuse.",
        security: [{ RefreshCookie: [] }],
        responses: {
          "200": authResponse,
          "401": { description: "Missing, invalid, expired, or reused refresh token", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/auth/logout": {
      post: {
        tags: ["Auth"],
        summary: "Revoke the current refresh session and clear the cookie",
        security: [{ RefreshCookie: [] }],
        responses: {
          "200": {
            description: "Logged out",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: { loggedOut: { type: "boolean", example: true } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/auth/providers": {
      get: {
        tags: ["Auth"],
        summary: "List enabled authentication providers",
        responses: {
          "200": {
            description: "Enabled OAuth provider flags",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        github: { type: "boolean", example: false },
                        google: { type: "boolean", example: false },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/auth/github": {
      get: {
        tags: ["Auth"],
        summary: "Start GitHub OAuth flow",
        description: "Sets a signed/random state cookie and redirects to GitHub when OAuth env vars are configured.",
        responses: {
          "302": { description: "Redirects to GitHub authorize page" },
          "404": { description: "GitHub OAuth not configured", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/auth/github/callback": {
      get: {
        tags: ["Auth"],
        summary: "Complete GitHub OAuth flow",
        parameters: [
          { name: "code", in: "query", required: true, schema: { type: "string" } },
          { name: "state", in: "query", required: true, schema: { type: "string" } },
        ],
        responses: {
          "302": { description: "Sets SameSite=Strict refreshToken cookie and redirects to CLIENT_URL/dashboard" },
          "401": { description: "Invalid OAuth state or code", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "GitHub OAuth not configured", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/auth/google": {
      get: {
        tags: ["Auth"],
        summary: "Start Google OAuth flow",
        description: "Sets a random state cookie and redirects to Google when OAuth env vars are configured.",
        responses: {
          "302": { description: "Redirects to Google authorize page" },
          "404": { description: "Google OAuth not configured", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/auth/google/callback": {
      get: {
        tags: ["Auth"],
        summary: "Complete Google OAuth flow",
        parameters: [
          { name: "code", in: "query", required: true, schema: { type: "string" } },
          { name: "state", in: "query", required: true, schema: { type: "string" } },
        ],
        responses: {
          "302": { description: "Sets SameSite=Strict refreshToken cookie and redirects to CLIENT_URL/dashboard" },
          "401": { description: "Invalid OAuth state or code", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Google OAuth not configured", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/users/me": {
      get: {
        tags: ["Users"],
        summary: "Get current authenticated user profile",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": {
            description: "Current user profile",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: publicUserSchema,
                  },
                },
              },
            },
          },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
      delete: {
        tags: ["Users"],
        summary: "Permanently delete the authenticated user account",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["confirmText"],
                properties: {
                  confirmText: { type: "string", example: "DELETE" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Account deleted and refresh cookie cleared" },
          "400": { description: "Confirmation text mismatch", content: { "application/json": { schema: errorResponse } } },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/users/me/export": {
      get: {
        tags: ["Users"],
        summary: "Export authenticated user's account, monitors, incidents, channels, and sessions",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "JSON data export" },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/users/me/sessions": {
      get: {
        tags: ["Users"],
        summary: "List active sessions for the authenticated user",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "Active sessions (tokenHash excluded)" },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
      delete: {
        tags: ["Users"],
        summary: "Revoke active sessions for the authenticated user",
        security: [{ BearerAuth: [] }],
        parameters: [
          {
            name: "keepCurrent",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["true", "false"] },
          },
        ],
        responses: {
          "200": { description: "Sessions revoked" },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/users/me/sessions/{id}": {
      delete: {
        tags: ["Users"],
        summary: "Revoke a specific session owned by the authenticated user",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Session revoked" },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Session not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
  },
} as const;
