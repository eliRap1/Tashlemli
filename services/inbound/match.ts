import { db } from "@/lib/db/client";
import { claims } from "@/lib/db/schema/claims";
import { claimEvents } from "@/lib/db/schema/claim-events";
import { or, sql } from "drizzle-orm";

export async function matchClaim(plusAddress: string | undefined, references: string[], inReplyTo: string | null): Promise<string | null> {
  if (plusAddress) {
    const m = plusAddress.match(/claims\+([^@]+)@/i);
    if (m) {
      const short = m[1];
      // Reject if short contains LIKE wildcards (% or _) or other non-token chars.
      // Claim tokens are JWTs (base64url + dots), so only [-_A-Za-z0-9.] are valid.
      if (/^[-_A-Za-z0-9.]+$/.test(short)) {
        const [c] = await db.select().from(claims).where(sql`${claims.claimToken} LIKE ${short + "%"} ESCAPE '\\'`).limit(1);
        if (c) return c.id;
      }
    }
  }
  const candidates = [inReplyTo, ...references].filter(Boolean) as string[];
  if (candidates.length) {
    const [hit] = await db
      .select({ claimId: claimEvents.claimId })
      .from(claimEvents)
      .where(or(...candidates.map((mid) => sql`metadata->>'messageId' = ${mid}`)))
      .limit(1);
    if (hit) return hit.claimId;
  }
  return null;
}
