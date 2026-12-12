import type { z } from 'zod';

/** Parses untrusted input with a Zod schema (throws ZodError -> 400). */
export const parse = <T extends z.ZodType>(schema: T, data: unknown): z.infer<T> => schema.parse(data);
