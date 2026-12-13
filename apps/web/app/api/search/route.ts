import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/session";
import { searchWorkspace } from "@/lib/domain/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const query = new URL(request.url).searchParams.get("q") ?? "";
  const headers = { "cache-control": "no-store" };
  try {
    const result = await searchWorkspace(user.id, query);
    return NextResponse.json(result, { headers });
  } catch (error) {
    console.error("[workos] search failed", error);
    return NextResponse.json({ error: "SEARCH_FAILED" }, { status: 500, headers });
  }
}
