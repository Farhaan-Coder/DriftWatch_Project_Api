export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "DriftWatch API",
    version: "1.0.0",
    description:
      "REST API for DriftWatch — API availability, latency, and JSON schema drift monitoring.",
  },
  servers: [{ url: "/api/v1", description: "Version 1 API" }],
  paths: {
    "/health": {
      get: {
        summary: "Liveness probe",
        servers: [{ url: "/" }],
        responses: {
          "200": {
            description: "API process is alive",
          },
        },
      },
    },
    "/ready": {
      get: {
        summary: "Readiness probe (PostgreSQL & Redis)",
        servers: [{ url: "/" }],
        responses: {
          "200": { description: "Database and Redis are reachable" },
          "503": { description: "One or more dependencies are unavailable" },
        },
      },
    },
  },
} as const;
