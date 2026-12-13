import { db, createListenClient } from "@/lib/db/client";
import { claimEvents } from "@/lib/db/schema/claim-events";
import { asc, eq } from "drizzle-orm";
import { verifyClaimToken } from "@/lib/jwt/claim-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ENC = new TextEncoder();
const frame = (id: string, data: unknown) => ENC.encode(`id: ${id}\ndata: ${JSON.stringify(data)}\n\n`);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  let claimId: string;
  try { claimId = (await verifyClaimToken(token)).claim_id; }
  catch { return new Response("forbidden", { status: 403 }); }

  const lastId = req.headers.get("last-event-id") ?? null;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sql = createListenClient();

      const rows = await db
        .select()
        .from(claimEvents)
        .where(eq(claimEvents.claimId, claimId))
        .orderBy(asc(claimEvents.occurredAt));
      const idx = lastId ? rows.findIndex((e) => e.id === lastId) : -1;
      const past = idx >= 0 ? rows.slice(idx + 1) : rows;
      for (const e of past) {
        controller.enqueue(frame(e.id, e));
      }

      let hb: ReturnType<typeof setInterval> | undefined;
      const close = async () => {
        if (hb !== undefined) clearInterval(hb);
        try { await sql.end(); } catch {}
        try { controller.close(); } catch {}
      };

      try {
        await sql.listen("claim_events", async (payload) => {
          if (payload !== claimId) return;
          const recent = await db.select().from(claimEvents).where(eq(claimEvents.claimId, claimId)).orderBy(asc(claimEvents.occurredAt));
          const last = recent[recent.length - 1];
          if (last) controller.enqueue(frame(last.id, last));
        });
      } catch (err) {
        await close();
        controller.error(err);
        return;
      }

      hb = setInterval(() => controller.enqueue(ENC.encode(`: hb\n\n`)), 25_000);
      (req as any).signal?.addEventListener?.("abort", close);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
      connection: "keep-alive",
    },
  });
}
