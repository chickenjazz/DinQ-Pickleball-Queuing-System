"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { getStaffContext, type StaffContext } from "@/lib/admin/data";
import { createClient } from "@/lib/supabase/client";

import { AdminShell } from "./admin-shell";
import { LoginForm } from "./login-form";
import { NotStaff } from "./not-staff";

type StaffCtx = Extract<StaffContext, { kind: "staff" }> & {
  sb: ReturnType<typeof createClient>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<StaffCtx | null>(null);

export function useStaff(): StaffCtx {
  const v = use(Ctx);
  if (!v) throw new Error("useStaff must be used inside <AdminGate>");
  return v;
}

/**
 * /admin requires a signed-in, non-anonymous user who is in venue_staff.
 * Signed-out and anonymous (player) sessions get the login screen; a signed-in
 * user with no venue gets "Ask the club owner to add you".
 *
 * This is a UX gate only: every read and write below it goes through RLS and the
 * staff checks inside the RPCs.
 */
export function AdminGate({
  children,
  wide,
  bare,
}: {
  children: ReactNode;
  wide?: boolean;
  /** Staff content renders without the green header bar (kiosk mode). */
  bare?: boolean;
}) {
  const sb = useMemo(() => createClient(), []);
  const [ctx, setCtx] = useState<StaffContext | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      setCtx(await getStaffContext(sb));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check your access");
    }
  }, [sb]);

  useEffect(() => {
    // Initial access check; refresh() only sets state after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const { data } = sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void refresh();
    });
    return () => data.subscription.unsubscribe();
  }, [sb, refresh]);

  const signOut = useCallback(async () => {
    await sb.auth.signOut();
    await refresh();
  }, [sb, refresh]);

  if (error) {
    return (
      <AdminShell>
        <div role="alert" className="mx-auto max-w-md rounded-xl border bg-card p-6">
          <p className="text-lg font-semibold">We couldn&apos;t check your access</p>
          <p className="mt-1 text-muted-foreground">{error}</p>
          <button className="mt-4 h-12 rounded-full bg-court px-6 font-semibold text-line" onClick={refresh}>
            Try again
          </button>
        </div>
      </AdminShell>
    );
  }

  if (!ctx) {
    return (
      <AdminShell>
        <div className="mx-auto mt-10 h-40 max-w-md animate-pulse rounded-xl bg-muted" aria-label="Loading" />
      </AdminShell>
    );
  }

  if (ctx.kind === "signed_out" || ctx.kind === "anonymous") {
    return (
      <AdminShell>
        <LoginForm wasAnonymous={ctx.kind === "anonymous"} />
      </AdminShell>
    );
  }

  if (ctx.kind === "not_staff") {
    return (
      <AdminShell email={ctx.email} onSignOut={signOut}>
        <NotStaff email={ctx.email} onCreated={refresh} />
      </AdminShell>
    );
  }

  return (
    <Ctx value={{ ...ctx, sb, refresh }}>
      {bare ? (
        children
      ) : (
        <AdminShell email={ctx.email} onSignOut={signOut} wide={wide}>
          {children}
        </AdminShell>
      )}
    </Ctx>
  );
}
