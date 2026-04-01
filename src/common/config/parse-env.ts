import { z } from 'zod';

/**
 * Validates process.env against a Zod schema.
 * Throws a descriptive error listing all invalid/missing variables on failure.
 */
export function parseEnv<T extends z.ZodTypeAny>(
  schema: T,
  namespace: string,
): z.infer<T> {
  const result = schema.safeParse(process.env);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  • ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    throw new Error(
      `[Config] Invalid environment variables for "${namespace}":\n${issues}`,
    );
  }

  return result.data;
}
