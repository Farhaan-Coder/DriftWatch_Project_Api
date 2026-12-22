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
      Pagination: {
        type: "object",
        properties: {
          total: { type: "integer", example: 100 },
          page: { type: "integer", example: 1 },
          limit: { type: "integer", example: 20 },
          totalPages: { type: "integer", example: 5 },
        },
        required: ["total", "page", "limit", "totalPages"],
      },
      Monitor: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string", example: "Orders API" },
          url: { type: "string", example: "https://api.example.com/orders" },
          method: { type: "string", enum: ["GET", "HEAD", "POST"] },
          headers: { type: "object", additionalProperties: { type: "string" } },
          body: { type: "string", nullable: true },
          hasBody: { type: "boolean" },
          expectedStatuses: { type: "array", items: { type: "integer" } },
          intervalSeconds: { type: "integer", enum: [60, 300, 900, 1800, 3600] },
          timeoutMs: { type: "integer", example: 10000 },
          latencyThresholdMs: { type: "integer", nullable: true, example: 1500 },
          failureThreshold: { type: "integer", example: 3 },
          status: { type: "string", enum: ["PENDING", "UP", "DEGRADED", "DOWN", "PAUSED"] },
          isPaused: { type: "boolean" },
          lastCheckedAt: { type: "string", format: "date-time", nullable: true },
          lastLatencyMs: { type: "integer", nullable: true },
          uptime24h: { type: "number", nullable: true },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
        },
      },
      CheckResult: {
        type: "object",
        properties: {
          id: { type: "string" },
          monitorId: { type: "string" },
          checkedAt: { type: "string", format: "date-time" },
          outcome: { type: "string", enum: ["UP", "DEGRADED", "DOWN"] },
          statusCode: { type: "integer", nullable: true },
          latencyMs: { type: "integer" },
          errorType: { type: "string", nullable: true },
          responseBytes: { type: "integer", nullable: true },
          failureSample: { type: "object", nullable: true },
          schemaVersionId: { type: "string", nullable: true },
          schemaDiff: {
            type: "object",
            nullable: true,
            properties: {
              schemaVersionId: { type: "string" },
              version: { type: "integer" },
              diffs: { type: "array", items: { $ref: "#/components/schemas/SchemaDiffEntry" } },
              totalDiffs: { type: "integer" },
            },
          },
          latencyAnomaly: { type: "boolean" },
          schemaDrift: { type: "boolean" },
        },
      },
      SchemaDiffEntry: {
        type: "object",
        properties: {
          path: { type: "string", example: "$.user.id" },
          kind: { type: "string", enum: ["missing", "added", "type_changed"] },
          summary: { type: "string", example: "Type changed from integer to string" },
          beforeType: { type: "string", example: "integer" },
          afterType: { type: "string", example: "string" },
        },
        required: ["path", "kind", "summary"],
      },
      SchemaVersion: {
        type: "object",
        properties: {
          id: { type: "string" },
          monitorId: { type: "string" },
          version: { type: "integer", example: 1 },
          schema: { type: "object" },
          baselineSample: { type: "object", nullable: true },
          isActive: { type: "boolean", example: true },
          createdAt: { type: "string", format: "date-time" },
        },
        required: ["id", "monitorId", "version", "schema", "isActive", "createdAt"],
      },
      Incident: {
        type: "object",
        properties: {
          id: { type: "string" },
          monitorId: { type: "string" },
          monitorName: { type: "string" },
          monitorUrl: { type: "string" },
          type: { type: "string", enum: ["AVAILABILITY", "LATENCY", "SCHEMA"] },
          state: { type: "string", enum: ["open", "acknowledged", "resolved"] },
          startedAt: { type: "string", format: "date-time" },
          acknowledgedAt: { type: "string", format: "date-time", nullable: true },
          resolvedAt: { type: "string", format: "date-time", nullable: true },
          details: { type: "object" },
        },
      },
      AlertChannel: {
        type: "object",
        properties: {
          id: { type: "string" },
          type: { type: "string", enum: ["EMAIL", "WEBHOOK"] },
          target: { type: "string" },
          verified: { type: "boolean" },
          verifiedAt: { type: "string", format: "date-time", nullable: true },
          hasSecret: { type: "boolean" },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      DashboardSummary: {
        type: "object",
        properties: {
          monitors: {
            type: "object",
            properties: {
              total: { type: "integer", example: 6 },
              pending: { type: "integer", example: 0 },
              up: { type: "integer", example: 4 },
              degraded: { type: "integer", example: 1 },
              down: { type: "integer", example: 1 },
              paused: { type: "integer", example: 0 },
            },
            required: ["total", "pending", "up", "degraded", "down", "paused"],
          },
          openIncidents: { type: "integer", example: 2 },
        },
        required: ["monitors", "openIncidents"],
      },
      MonitorStats: {
        type: "object",
        properties: {
          monitorId: { type: "string" },
          range: { type: "string", enum: ["24h", "7d", "30d"], example: "24h" },
          uptime: {
            type: "object",
            properties: {
              "24h": { type: "number", nullable: true, example: 99.86 },
              "7d": { type: "number", nullable: true, example: 99.92 },
              "30d": { type: "number", nullable: true, example: 99.95 },
            },
            required: ["24h", "7d", "30d"],
          },
          uptimeBars: {
            type: "object",
            properties: {
              "24h": { type: "array", items: { type: "string", enum: ["up", "degraded", "down"] } },
              "7d": { type: "array", items: { type: "string", enum: ["up", "degraded", "down"] } },
              "30d": { type: "array", items: { type: "string", enum: ["up", "degraded", "down"] } },
            },
            required: ["24h", "7d", "30d"],
          },
          latency: {
            type: "object",
            properties: {
              avgMs: { type: "integer", nullable: true, example: 142 },
              p95Ms: { type: "integer", nullable: true, example: 318 },
              completedChecks: { type: "integer", example: 288 },
              series: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    timestamp: { type: "string", format: "date-time" },
                    avgMs: { type: "integer", example: 142 },
                    p95Ms: { type: "integer", example: 318 },
                    totalChecks: { type: "integer", example: 12 },
                    status: { type: "string", enum: ["up", "degraded", "down"] },
                  },
                },
              },
            },
            required: ["avgMs", "p95Ms", "completedChecks", "series"],
          },
        },
        required: ["monitorId", "range", "uptime", "uptimeBars", "latency"],
      },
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
        summary: "Readiness probe (PostgreSQL, Redis & Worker Heartbeat)",
        servers: [{ url: "/" }],
        responses: {
          "200": {
            description: "Database, Redis, and worker heartbeat are healthy",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        status: { type: "string", enum: ["ready", "degraded"] },
                        dependencies: {
                          type: "object",
                          properties: {
                            postgres: { type: "string", enum: ["up", "down"] },
                            redis: { type: "string", enum: ["up", "down"] },
                            worker: { type: "string", enum: ["up", "down"] },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "503": { description: "One or more dependencies (postgres, redis, worker) are unavailable" },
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
    "/monitors": {
      get: {
        tags: ["Monitors"],
        summary: "List monitors owned by the authenticated user",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
          { name: "status", in: "query", schema: { type: "string", enum: ["PENDING", "UP", "DEGRADED", "DOWN", "PAUSED"] } },
          { name: "method", in: "query", schema: { type: "string", enum: ["GET", "HEAD", "POST"] } },
          { name: "search", in: "query", schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Paginated monitors list with masked secrets" },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
      post: {
        tags: ["Monitors"],
        summary: "Create a monitor (max 50 per user) and schedule checks",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "url"],
                properties: {
                  name: { type: "string", example: "Orders API" },
                  url: { type: "string", example: "https://api.example.com/orders" },
                  method: { type: "string", enum: ["GET", "HEAD", "POST"], default: "GET" },
                  headers: { type: "object", additionalProperties: { type: "string" } },
                  body: { type: "string", nullable: true },
                  expectedStatuses: { type: "array", items: { type: "integer" }, example: [200] },
                  intervalSeconds: { type: "integer", enum: [60, 300, 900, 1800, 3600], default: 300 },
                  timeoutMs: { type: "integer", minimum: 1000, maximum: 30000, default: 10000 },
                  latencyThresholdMs: { type: "integer", nullable: true, example: 1500 },
                  failureThreshold: { type: "integer", minimum: 1, maximum: 10, default: 3 },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Monitor created" },
          "400": { description: "Validation failed or blocked SSRF target", content: { "application/json": { schema: errorResponse } } },
          "403": { description: "50-monitor cap reached", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/test": {
      post: {
        tags: ["Monitors"],
        summary: "Execute a one-off SSRF-guarded check without saving CheckResult history",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "Immediate check outcome" },
          "400": { description: "Blocked SSRF target or invalid input", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/{id}": {
      get: {
        tags: ["Monitors"],
        summary: "Get a single owned monitor",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Monitor details" },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
      patch: {
        tags: ["Monitors"],
        summary: "Update a monitor and reschedule if interval changed",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Monitor updated" },
          "400": { description: "Validation or SSRF error", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
      delete: {
        tags: ["Monitors"],
        summary: "Soft-delete a monitor and remove its BullMQ scheduler",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Monitor soft-deleted" },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/{id}/pause": {
      post: {
        tags: ["Monitors"],
        summary: "Pause a monitor and remove its BullMQ scheduler",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Monitor paused" },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/{id}/resume": {
      post: {
        tags: ["Monitors"],
        summary: "Resume a paused monitor and re-register its BullMQ scheduler",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Monitor resumed" },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/{id}/checks": {
      get: {
        tags: ["Monitors"],
        summary: "List paginated check results for an owned monitor",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
        ],
        responses: {
          "200": { description: "Paginated check history" },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/{id}/stats": {
      get: {
        tags: ["Monitors"],
        summary: "Get uptime (24h/7d/30d) and average/p95 latency series for an owned monitor",
        description:
          "Uptime = (UP + DEGRADED) / completed checks (null when no completed checks; paused periods excluded). Uses raw CheckResult rows for 24h/7d and DailyStat for completed days plus today's raw rows for 30d.",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          {
            name: "range",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["24h", "7d", "30d"], default: "24h" },
          },
        ],
        responses: {
          "200": {
            description: "Monitor uptime and latency statistics (no pagination wrapper)",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: { $ref: "#/components/schemas/MonitorStats" },
                  },
                },
              },
            },
          },
          "400": { description: "Invalid range query parameter", content: { "application/json": { schema: errorResponse } } },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/monitors/{id}/schemas": {
      get: {
        tags: ["Schemas"],
        summary: "List all JSON Schema baseline versions for an owned monitor (newest first)",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Schema versions ordered descending by version",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: { type: "array", items: { $ref: "#/components/schemas/SchemaVersion" } },
                  },
                },
              },
            },
          },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
      post: {
        tags: ["Schemas"],
        summary: "Capture live baseline, save an edited schema, or accept latest drift as a new version",
        description:
          "Actions: 'capture' (SSRF-guarded live fetch + inference, rate-limited), 'save' (strict Ajv + ReDoS/depth/size/$ref hardening), or 'accept' (promotes latest drifted sample to a new active version and resolves any open SCHEMA incident).",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                oneOf: [
                  {
                    type: "object",
                    required: ["action"],
                    properties: { action: { type: "string", enum: ["capture"] } },
                  },
                  {
                    type: "object",
                    required: ["action", "schema"],
                    properties: {
                      action: { type: "string", enum: ["save"] },
                      schema: { type: "object" },
                    },
                  },
                  {
                    type: "object",
                    required: ["action"],
                    properties: { action: { type: "string", enum: ["accept"] } },
                  },
                ],
              },
            },
          },
        },
        responses: {
          "201": {
            description: "New active schema version created",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: { $ref: "#/components/schemas/SchemaVersion" },
                  },
                },
              },
            },
          },
          "400": { description: "Validation, SSRF, or unsafe schema error", content: { "application/json": { schema: errorResponse } } },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Monitor not found", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded (capture)", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/dashboard/summary": {
      get: {
        tags: ["Dashboard"],
        summary: "Get monitor status counts and open incident count for the authenticated user",
        description: "Ignores soft-deleted monitors and resolved incidents.",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": {
            description: "Dashboard summary counts (no pagination wrapper)",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: { $ref: "#/components/schemas/DashboardSummary" },
                  },
                },
              },
            },
          },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/incidents": {
      get: {
        tags: ["Incidents"],
        summary: "List incidents for monitors owned by the authenticated user",
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
          { name: "state", in: "query", schema: { type: "string", enum: ["open", "acknowledged", "resolved", "active"] } },
          { name: "type", in: "query", schema: { type: "string", enum: ["AVAILABILITY", "LATENCY", "SCHEMA"] } },
          { name: "monitorId", in: "query", schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Paginated incidents list" },
          "401": { description: "Unauthorized", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/incidents/{id}": {
      get: {
        tags: ["Incidents"],
        summary: "Get a single owned incident including AlertDelivery attempts",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Incident with delivery attempts" },
          "404": { description: "Incident not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/incidents/{id}/acknowledge": {
      post: {
        tags: ["Incidents"],
        summary: "Acknowledge an open owned incident",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Incident acknowledged" },
          "400": { description: "Already resolved", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Incident not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/alert-channels": {
      get: {
        tags: ["Alert Channels"],
        summary: "List alert channels owned by the authenticated user",
        security: [{ BearerAuth: [] }],
        responses: {
          "200": { description: "Alert channels with masked targets" },
        },
      },
      post: {
        tags: ["Alert Channels"],
        summary: "Create an EMAIL (requires verification) or WEBHOOK (HMAC-SHA256) alert channel",
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["type", "target"],
                properties: {
                  type: { type: "string", enum: ["EMAIL", "WEBHOOK"] },
                  target: { type: "string", example: "alerts@example.com" },
                  secret: { type: "string", minLength: 16, maxLength: 256 },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Alert channel created" },
          "400": { description: "Validation or SSRF error", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/alert-channels/{id}": {
      delete: {
        tags: ["Alert Channels"],
        summary: "Delete an owned alert channel",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Alert channel deleted" },
          "404": { description: "Alert channel not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/alert-channels/verify": {
      get: {
        tags: ["Alert Channels"],
        summary: "Verify an email alert channel via signed token link",
        parameters: [{ name: "token", in: "query", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Email channel verified" },
          "302": { description: "Redirects to settings on browser click" },
          "400": { description: "Invalid or expired verification token", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/alert-channels/{id}/verify": {
      post: {
        tags: ["Alert Channels"],
        summary: "Verify an email alert channel via signed token submitted in body",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["token"],
                properties: {
                  token: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Email channel verified" },
          "400": { description: "Invalid or expired verification token", content: { "application/json": { schema: errorResponse } } },
          "404": { description: "Alert channel not found", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
    "/alert-channels/{id}/resend-verification": {
      post: {
        tags: ["Alert Channels"],
        summary: "Resend verification email for an unverified email alert channel",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Verification email dispatched" },
          "404": { description: "Alert channel not found", content: { "application/json": { schema: errorResponse } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorResponse } } },
        },
      },
    },
  },
} as const;
