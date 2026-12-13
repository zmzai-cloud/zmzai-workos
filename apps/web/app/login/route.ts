import { NextResponse } from "next/server";
import { getServerEnvironment } from "@/config/env";

// Return only to a WorkOS page. Never accept a caller-supplied login origin.
export function GET(request: Request) {
  const origin = process.env.WORKOS_WEB_ORIGIN || "https://workos.zmzai.cloud";
  const login = new URL(getServerEnvironment()?.AUTH_LOGIN_URL || "https://auth.zmzai.cloud/login");
  const ref = URL.parse(request.headers.get("referer") || "");
  const path = ref?.origin === origin && /^\/[a-zA-Z0-9_/-]+$/.test(ref.pathname) ? ref.pathname : "/dashboard";
  login.searchParams.set("next", origin + path);
  return NextResponse.redirect(login);
}
