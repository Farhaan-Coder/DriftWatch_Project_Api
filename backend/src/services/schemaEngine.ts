import Ajv, { type ValidateFunction } from "ajv";
import { AppError } from "../utils/errors";

export const MAX_SCHEMA_BYTES = 8 * 1024; // 8 KB serialized schema budget (within 10 KB API body limit)
export const MAX_SCHEMA_DEPTH = 10;
export const MAX_SCHEMA_NODES = 500;
export const MAX_INFERRED_ARRAY_ITEMS = 20;
export const MAX_SAMPLE_BYTES = 64 * 1024; // 64 KB cap for stored samples (FR-17)

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|token|access_?token|refresh_?token|id_?token|password|passwd|secret|client_?secret|api_?key|apikey|x-api-key|private_?key|credentials?)$|(_|-)(password|passwd|secret|token|cookie|api_?key|apikey|private_?key|authorization)$/i;

export type SchemaDiffKind = "missing" | "added" | "type_changed";

export interface SchemaDiffEntry {
  path: string;
  kind: SchemaDiffKind;
  summary: string;
  beforeType?: string;
  afterType?: string;
}

export interface CompactSchemaDiff {
  schemaVersionId: string;
  version: number;
  diffs: SchemaDiffEntry[];
  totalDiffs: number;
}

export type JsonSchemaObject = Record<string, unknown>;

function createHardenedAjv(): Ajv {
  // Strict mode enabled; zero custom keywords, zero executable formats, zero remote $ref loaders.
  return new Ajv({
    strict: true,
    allowUnionTypes: true,
    allErrors: true,
    code: { optimize: false },
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Redacts sensitive keys and Bearer tokens recursively, preserving structure within maxDepth.
 */
export function redactSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 12 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => redactSensitiveValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSensitiveValue(entry, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === "string") {
    return value.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
  }
  return value;
}

/**
 * Redacts sensitive fields from a baseline JSON sample and guarantees <= 64 KB UTF-8 JSON size.
 */
export function sanitizeBaselineSample(
  value: unknown,
  maxBytes = MAX_SAMPLE_BYTES,
): unknown {
  const redacted = redactSensitiveValue(value);
  const serialized = JSON.stringify(redacted);
  if (serialized === undefined) return null;
  if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
    return redacted;
  }

  // Fallback compact truncated representation strictly within maxBytes
  const prefixBytes = Math.max(256, maxBytes - 128);
  const truncatedText = Buffer.from(serialized, "utf8")
    .subarray(0, prefixBytes)
    .toString("utf8");
  return {
    truncated: true,
    preview: truncatedText,
  };
}

/**
 * Walks an untrusted user-provided JSON Schema and enforces PRD 9.2 limits:
 * - Size <= 8 KB
 * - Depth <= 10, node count <= 500
 * - Local-only $ref ("#" or "#/..."), never remote URLs
 * - Strictly rejects `pattern` and `patternProperties` to prevent ReDoS without native addons
 * - Compiles under Ajv strict mode with no custom executable formats
 */
export function validateAndHardenSchema(rawSchema: unknown): {
  schema: JsonSchemaObject;
  validate: ValidateFunction;
} {
  if (!isPlainObject(rawSchema)) {
    throw new AppError(400, "UNSAFE_SCHEMA", "Schema must be a JSON object");
  }

  const serialized = JSON.stringify(rawSchema);
  if (!serialized || Buffer.byteLength(serialized, "utf8") > MAX_SCHEMA_BYTES) {
    throw new AppError(
      400,
      "UNSAFE_SCHEMA",
      `Schema exceeds maximum size of ${MAX_SCHEMA_BYTES} bytes`,
    );
  }

  let nodeCount = 0;

  function inspectNode(node: unknown, depth: number, inSchemaPosition: boolean): void {
    if (depth > MAX_SCHEMA_DEPTH) {
      throw new AppError(
        400,
        "UNSAFE_SCHEMA",
        `Schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`,
      );
    }

    nodeCount++;
    if (nodeCount > MAX_SCHEMA_NODES) {
      throw new AppError(
        400,
        "UNSAFE_SCHEMA",
        `Schema exceeds maximum node count of ${MAX_SCHEMA_NODES}`,
      );
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        inspectNode(item, depth + 1, inSchemaPosition);
      }
      return;
    }

    if (!isPlainObject(node)) {
      return;
    }

    if (inSchemaPosition) {
      if ("pattern" in node || "patternProperties" in node) {
        throw new AppError(
          400,
          "UNSAFE_SCHEMA",
          "Keywords 'pattern' and 'patternProperties' are not allowed (ReDoS protection)",
        );
      }

      if ("$async" in node || "$dynamicRef" in node || "$dynamicAnchor" in node) {
        throw new AppError(
          400,
          "UNSAFE_SCHEMA",
          "Dynamic or async JSON Schema keywords are not allowed",
        );
      }

      if ("$id" in node && typeof node.$id === "string" && /^[a-z]+:\/\//i.test(node.$id)) {
        throw new AppError(
          400,
          "UNSAFE_SCHEMA",
          "Remote $id URIs are not allowed in schemas",
        );
      }

      if ("$ref" in node) {
        const ref = node.$ref;
        if (typeof ref !== "string" || (ref !== "#" && !ref.startsWith("#/"))) {
          throw new AppError(
            400,
            "UNSAFE_SCHEMA",
            "Remote or external $ref is not allowed; only local '#/' references are permitted",
          );
        }
      }
    }

    const keys = Object.keys(node);
    if (keys.length > 200) {
      throw new AppError(
        400,
        "UNSAFE_SCHEMA",
        "Schema object exceeds maximum of 200 keys",
      );
    }

    for (const key of keys) {
      const val = node[key];
      if (key === "properties" || key === "$defs" || key === "definitions") {
        if (isPlainObject(val)) {
          for (const propSchema of Object.values(val)) {
            inspectNode(propSchema, depth + 1, true);
          }
        }
      } else if (
        key === "items" ||
        key === "additionalProperties" ||
        key === "contains" ||
        key === "not"
      ) {
        inspectNode(val, depth + 1, isPlainObject(val));
      } else if (key === "allOf" || key === "anyOf" || key === "oneOf" || key === "prefixItems") {
        if (Array.isArray(val)) {
          for (const branch of val) {
            inspectNode(branch, depth + 1, isPlainObject(branch));
          }
        }
      } else if (key === "enum" || key === "required" || key === "type") {
        inspectNode(val, depth + 1, false);
      } else {
        inspectNode(val, depth + 1, isPlainObject(val));
      }
    }
  }

  inspectNode(rawSchema, 0, true);

  const ajv = createHardenedAjv();
  let validate: ValidateFunction;
  try {
    validate = ajv.compile(rawSchema);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON Schema";
    throw new AppError(400, "INVALID_SCHEMA", `Invalid or unsafe JSON Schema: ${message}`);
  }

  return { schema: rawSchema, validate };
}

function describeRuntimeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function mergeInferredSchemas(schemas: JsonSchemaObject[]): JsonSchemaObject {
  if (schemas.length === 0) return {};
  if (schemas.length === 1) return schemas[0]!;

  // If all schemas are objects, merge properties and intersect required fields.
  if (schemas.every((s) => s.type === "object")) {
    const allPropSchemas = new Map<string, JsonSchemaObject[]>();
    const propPresenceCounts = new Map<string, number>();

    for (const s of schemas) {
      const props = isPlainObject(s.properties) ? s.properties : {};
      const req = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
      for (const [key, propSchema] of Object.entries(props)) {
        if (!isPlainObject(propSchema)) continue;
        const list = allPropSchemas.get(key) ?? [];
        list.push(propSchema);
        allPropSchemas.set(key, list);
        if (req.has(key) || !Array.isArray(s.required)) {
          propPresenceCounts.set(key, (propPresenceCounts.get(key) ?? 0) + 1);
        }
      }
    }

    const mergedProps: Record<string, JsonSchemaObject> = {};
    const mergedRequired: string[] = [];
    for (const [key, list] of allPropSchemas.entries()) {
      mergedProps[key] = mergeInferredSchemas(list);
      if ((propPresenceCounts.get(key) ?? 0) === schemas.length) {
        mergedRequired.push(key);
      }
    }

    return {
      type: "object",
      properties: mergedProps,
      ...(mergedRequired.length > 0 ? { required: mergedRequired } : {}),
      additionalProperties: false,
    };
  }

  // Deduplicate by JSON string; widen integer + number -> number
  const uniqueMap = new Map<string, JsonSchemaObject>();
  for (const s of schemas) {
    uniqueMap.set(JSON.stringify(s), s);
  }
  const unique = Array.from(uniqueMap.values());
  if (unique.length === 1) return unique[0]!;

  const typesOnly = unique.every(
    (s) => typeof s.type === "string" && Object.keys(s).length === 1,
  );
  if (typesOnly) {
    const typeSet = new Set(unique.map((s) => s.type as string));
    if (typeSet.size === 2 && typeSet.has("integer") && typeSet.has("number")) {
      return { type: "number" };
    }
  }

  return { anyOf: unique };
}

function inferNode(value: unknown, depth: number): JsonSchemaObject {
  if (depth >= MAX_SCHEMA_DEPTH) {
    throw new AppError(
      400,
      "UNSAFE_SCHEMA",
      `Payload nesting exceeds maximum schema depth of ${MAX_SCHEMA_DEPTH}`,
    );
  }

  if (value === null) return { type: "null" };
  if (typeof value === "boolean") return { type: "boolean" };
  if (typeof value === "string") return { type: "string" };
  if (typeof value === "number") {
    return { type: Number.isInteger(value) ? "integer" : "number" };
  }

  if (Array.isArray(value)) {
    const sample = value.slice(0, MAX_INFERRED_ARRAY_ITEMS);
    if (sample.length === 0) {
      return { type: "array" };
    }
    const itemSchemas = sample.map((item) => inferNode(item, depth + 1));
    return {
      type: "array",
      items: mergeInferredSchemas(itemSchemas),
    };
  }

  if (isPlainObject(value)) {
    const properties: Record<string, JsonSchemaObject> = {};
    const required: string[] = [];
    for (const [key, entry] of Object.entries(value)) {
      properties[key] = inferNode(entry, depth + 1);
      required.push(key);
    }
    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    };
  }

  return {};
}

/**
 * Infers a hardened strict JSON Schema (with additionalProperties: false and <= 20 array items)
 * from a parsed JSON payload.
 */
export function inferJsonSchema(payload: unknown): JsonSchemaObject {
  if (!isPlainObject(payload) && !Array.isArray(payload)) {
    throw new AppError(
      400,
      "NON_JSON_RESPONSE",
      "Baseline payload must be a JSON object or array",
    );
  }

  const inferred = inferNode(payload, 0);
  const { schema } = validateAndHardenSchema(inferred);
  return schema;
}

function formatChildPath(basePath: string, key: string): string {
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)) {
    return `${basePath}.${key}`;
  }
  return `${basePath}["${key.replace(/"/g, '\\"')}"]`;
}

function resolveLocalRef(
  rootSchema: JsonSchemaObject,
  node: JsonSchemaObject,
  visitedRefs: Set<string>,
): JsonSchemaObject {
  if (typeof node.$ref !== "string") return node;
  const ref = node.$ref;
  if (visitedRefs.has(ref)) return node;
  visitedRefs.add(ref);

  if (ref === "#") return rootSchema;
  if (!ref.startsWith("#/")) return node;

  const segments = ref
    .slice(2)
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = rootSchema;
  for (const seg of segments) {
    if (!isPlainObject(current) || !(seg in current)) {
      return node;
    }
    current = current[seg];
  }
  return isPlainObject(current) ? current : node;
}

function schemaExpectedTypeLabel(schema: JsonSchemaObject): string {
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.type)) return schema.type.join(" | ");
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf
      .filter(isPlainObject)
      .map((s) => schemaExpectedTypeLabel(s))
      .join(" | ");
  }
  return "json";
}

function valueMatchesSimpleType(expected: string, actual: string): boolean {
  if (expected === actual) return true;
  if (expected === "number" && actual === "integer") return true;
  return false;
}

function collectStructuralDiffs(
  rootSchema: JsonSchemaObject,
  rawSchema: JsonSchemaObject,
  value: unknown,
  path: string,
  diffs: SchemaDiffEntry[],
  visitedRefs: Set<string>,
): void {
  if (diffs.length >= 100) return;

  const schema = resolveLocalRef(rootSchema, rawSchema, new Set(visitedRefs));

  if (Array.isArray(schema.anyOf)) {
    const branches = schema.anyOf.filter(isPlainObject);
    const actualType = describeRuntimeType(value);
    const matchingBranch = branches.find((b) => {
      if (typeof b.type === "string") return valueMatchesSimpleType(b.type, actualType);
      return false;
    });
    if (matchingBranch) {
      collectStructuralDiffs(rootSchema, matchingBranch, value, path, diffs, visitedRefs);
      return;
    }
    diffs.push({
      path,
      kind: "type_changed",
      summary: `Type changed from ${schemaExpectedTypeLabel(schema)} to ${actualType}`,
      beforeType: schemaExpectedTypeLabel(schema),
      afterType: actualType,
    });
    return;
  }

  const actualType = describeRuntimeType(value);
  if (typeof schema.type === "string") {
    if (!valueMatchesSimpleType(schema.type, actualType)) {
      diffs.push({
        path,
        kind: "type_changed",
        summary: `Type changed from ${schema.type} to ${actualType}`,
        beforeType: schema.type,
        afterType: actualType,
      });
      return;
    }
  } else if (Array.isArray(schema.type)) {
    const allowed = schema.type.filter((t): t is string => typeof t === "string");
    if (!allowed.some((t) => valueMatchesSimpleType(t, actualType))) {
      diffs.push({
        path,
        kind: "type_changed",
        summary: `Type changed from ${allowed.join(" | ")} to ${actualType}`,
        beforeType: allowed.join(" | "),
        afterType: actualType,
      });
      return;
    }
  }

  if (isPlainObject(value) && (schema.type === "object" || isPlainObject(schema.properties))) {
    const props = isPlainObject(schema.properties) ? schema.properties : {};
    const requiredList = Array.isArray(schema.required)
      ? schema.required.filter((k): k is string => typeof k === "string")
      : [];

    for (const reqKey of requiredList) {
      if (!(reqKey in value)) {
        const propSchema = isPlainObject(props[reqKey]) ? props[reqKey] : undefined;
        const expected = propSchema ? schemaExpectedTypeLabel(propSchema) : "unknown";
        diffs.push({
          path: formatChildPath(path, reqKey),
          kind: "missing",
          summary: `Missing required field (expected ${expected})`,
          beforeType: expected,
        });
      }
    }

    for (const [key, childVal] of Object.entries(value)) {
      if (key in props) {
        const childSchema = props[key];
        if (isPlainObject(childSchema)) {
          collectStructuralDiffs(
            rootSchema,
            childSchema,
            childVal,
            formatChildPath(path, key),
            diffs,
            visitedRefs,
          );
        }
      } else if (schema.additionalProperties === false) {
        const afterType = describeRuntimeType(childVal);
        diffs.push({
          path: formatChildPath(path, key),
          kind: "added",
          summary: `Added unexpected field (${afterType})`,
          afterType,
        });
      }
    }
    return;
  }

  if (Array.isArray(value) && isPlainObject(schema.items)) {
    const sample = value.slice(0, MAX_INFERRED_ARRAY_ITEMS);
    for (let i = 0; i < sample.length; i++) {
      collectStructuralDiffs(
        rootSchema,
        schema.items,
        sample[i],
        `${path}[${i}]`,
        diffs,
        visitedRefs,
      );
    }
  }
}

function ajvInstancePathToJsonPath(instancePath: string, extraProp?: string): string {
  const parts = instancePath
    .split("/")
    .slice(1)
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let path = "$";
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      path += `[${part}]`;
    } else {
      path = formatChildPath(path, part);
    }
  }
  if (extraProp) {
    path = formatChildPath(path, extraProp);
  }
  return path;
}

/**
 * Validates raw HTTP response body text against an active JSON Schema using Ajv strict mode,
 * and reports path-level diffs (`missing`, `added`, `type_changed`).
 * A non-JSON response against a JSON schema returns a root `type_changed` diff at "$".
 */
export function validateResponseAgainstSchema(
  activeSchema: JsonSchemaObject,
  rawBodyBytes: Uint8Array | undefined,
): { valid: boolean; parsedBody?: unknown; diffs: SchemaDiffEntry[] } {
  const rawText = rawBodyBytes
    ? new TextDecoder("utf-8", { fatal: false }).decode(rawBodyBytes).trim()
    : "";

  if (!rawText) {
    return {
      valid: false,
      diffs: [
        {
          path: "$",
          kind: "type_changed",
          summary: `Type changed from ${schemaExpectedTypeLabel(activeSchema)} to empty`,
          beforeType: schemaExpectedTypeLabel(activeSchema),
          afterType: "empty",
        },
      ],
    };
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText) as unknown;
  } catch {
    return {
      valid: false,
      diffs: [
        {
          path: "$",
          kind: "type_changed",
          summary: `Type changed from ${schemaExpectedTypeLabel(activeSchema)} to non-json`,
          beforeType: schemaExpectedTypeLabel(activeSchema),
          afterType: "non-json",
        },
      ],
    };
  }

  const { validate } = validateAndHardenSchema(activeSchema);
  const isValid = Boolean(validate(parsedBody));
  if (isValid) {
    return { valid: true, parsedBody, diffs: [] };
  }

  const diffs: SchemaDiffEntry[] = [];
  collectStructuralDiffs(activeSchema, activeSchema, parsedBody, "$", diffs, new Set());

  // Fallback for Ajv constraints not captured purely by structural diff (e.g. enum, minimum, minItems)
  if (diffs.length === 0 && Array.isArray(validate.errors)) {
    for (const err of validate.errors) {
      if (err.keyword === "required") {
        const missingProp = (err.params as { missingProperty?: string }).missingProperty;
        diffs.push({
          path: ajvInstancePathToJsonPath(err.instancePath, missingProp),
          kind: "missing",
          summary: err.message ?? "Missing required property",
        });
      } else if (err.keyword === "additionalProperties") {
        const extraProp = (err.params as { additionalProperty?: string }).additionalProperty;
        diffs.push({
          path: ajvInstancePathToJsonPath(err.instancePath, extraProp),
          kind: "added",
          summary: "Added unexpected field",
        });
      } else {
        diffs.push({
          path: ajvInstancePathToJsonPath(err.instancePath),
          kind: "type_changed",
          summary: err.message ?? "Schema validation failed",
          afterType: describeRuntimeType(parsedBody),
        });
      }
    }
  }

  return { valid: false, parsedBody, diffs };
}
