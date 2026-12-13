import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { fetchAgentSummary, fetchAllAgentWorkspaces } from "@/lib/agent-client";
import { getServerEnvironment } from "@/config/env";
import { getHomeData } from "@/lib/home";
import { Today } from "@/components/today";

export const dynamic = "force-dynamic";

async function loginRedirectUrl(): Promise<string> {
  const loginUrl = getServerEnvironment()?.AUTH_LOGIN_URL ?? "https://auth.zmzai.cloud/login";
  const headerList = await headers();
  const host = headerList.get("host") ?? "i.zmzai.cloud";
  const proto = headerList.get("x-forwarded-proto") ?? "https";
  return `${loginUrl}?next=${encodeURIComponent(`${proto}://${host}/dashboard`)}`;
}

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect(await loginRedirectUrl());

  const [summary, conversationWorkspaces, home] = await Promise.all([
    fetchAgentSummary(user.id),
    fetchAllAgentWorkspaces(user.id).catch(() => []),
    getHomeData(user.id).catch((error) => {
      console.error("[workos] home aggregation failed", error);
      return null;
    }),
  ]);
  const today = new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" });

  return <Today userName={user.name} email={user.email} workspaces={conversationWorkspaces}
    agentOk={summary.ok} home={home} date={today} />;
}
