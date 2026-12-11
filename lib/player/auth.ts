import type { DinqClient } from "./data";

let inFlight: Promise<string> | null = null;

/**
 * Make sure this device has a Supabase session, signing in anonymously if not
 * (ARCHITECTURE §3). Returns the auth user id. Concurrent callers share one sign-in,
 * so an early call on mount and a submit can't create two anonymous users.
 */
export function ensureSignedIn(supabase: DinqClient): Promise<string> {
  inFlight ??= (async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session?.user) return data.session.user.id;
    const { data: signedIn, error } = await supabase.auth.signInAnonymously();
    if (error || !signedIn.user) throw new Error(error?.message ?? "not authenticated");
    return signedIn.user.id;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
