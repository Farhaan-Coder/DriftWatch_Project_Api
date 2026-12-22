import crypto from "node:crypto";

/**
 * Signs a webhook payload using HMAC-SHA256 over "<timestamp>.<rawBody>".
 */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): { timestamp: number; signature: string; headerValue: string } {
  const signedContent = `${timestampSec}.${rawBody}`;
  const signature = crypto.createHmac("sha256", secret).update(signedContent, "utf8").digest("hex");
  return {
    timestamp: timestampSec,
    signature,
    headerValue: `sha256=${signature}`,
  };
}
