import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

/**
 * Magic-link landing. Handles both shapes Supabase can send:
 *  - PKCE: ?code=… (default for signInWithOtp from @supabase/ssr)
 *  - token hash: ?token_hash=…&type=magiclink (custom email templates, admin generateLink)
 * Then redirects to `next` (same-origin paths only).
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const nextParam = url.searchParams.get("next") ?? "/admin";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/admin";
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = (url.searchParams.get("type") ?? "magiclink") as EmailOtpType;

  const supabase = await createClient();
  let error: string | null = null;
  if (code) {
    const res = await supabase.auth.exchangeCodeForSession(code);
    error = res.error?.message ?? null;
  } else if (tokenHash) {
    const res = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    error = res.error?.message ?? null;
  } else {
    error = "The sign-in link is missing its code.";
  }

  const dest = new URL(error ? "/admin" : next, url.origin);
  if (error) dest.searchParams.set("auth_error", error);
  return NextResponse.redirect(dest);
}
