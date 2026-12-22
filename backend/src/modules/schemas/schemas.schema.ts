import { z } from "zod";

export const schemaActionBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("capture"),
  }),
  z.object({
    action: z.literal("save"),
    schema: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal("accept"),
  }),
]);

export type SchemaActionBody = z.infer<typeof schemaActionBodySchema>;
