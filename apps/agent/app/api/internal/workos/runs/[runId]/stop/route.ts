import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectMongo } from "@/lib/database/mongodb";
import { isWorkosServiceAuthorized, isWorkosUserId } from "@/lib/workos-service-auth";
import { getOwnedWorkosSession } from "@/lib/workos-session-access";
import { RunModel } from "@/models/run";

export const runtime = "nodejs";
const body = z.object({
  sessionId: z.string().regex(/^ses_[a-zA-Z0-9_-]+$/),
  userId: z.string().refine(isWorkosUserId),
}).strict();

export async function POST(request: NextRequest, context: { params: Promise<{ runId: string }> }) {
  if (!isWorkosServiceAuthorized(request)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  const { sessionId, userId } = parsed.data;
  const { runId } = await context.params;
  await connectMongo();
  const session = await getOwnedWorkosSession(sessionId, userId);
  if (!session) return NextResponse.json({ error: "SESSION_NOT_FOUND" }, { status: 404 });
  const identity = { runId, sessionId, userId, workspaceId: session.workspaceId };
  const result = await RunModel.updateOne(
    { ...identity, active: true, dshPhase: { $in: ["running", "stopping"] } },
    { $set: { dshPhase: "stopping" } },
  );
  if (result.matchedCount) return NextResponse.json({ status: "stopping" }, { status: 202 });
  if (await RunModel.exists({ ...identity, status: "cancelled" })) return NextResponse.json({ status: "cancelled" });
  return NextResponse.json({ error: "RUN_NOT_ACTIVE" }, { status: 409 });
}
