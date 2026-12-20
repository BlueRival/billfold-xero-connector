import type { z } from 'zod';

/** Reads a text as JSON through a schema. Gives undefined when it is not JSON or does not fit. */
export function readJson<T>(text: string, schema: z.ZodType<T>): T | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
