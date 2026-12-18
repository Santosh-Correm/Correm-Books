/** A fresh key for a money-moving request; reuse it when retrying the same submission. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
