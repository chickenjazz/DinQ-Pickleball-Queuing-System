import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

import type { Board } from "./types";

/**
 * Fetch the display-safe board for a session through `public_session_board` (callable by anon).
 * Returns null when the session does not exist. Throws on network/RPC errors.
 */
export async function fetchBoard(
  sessionId: string,
  client: SupabaseClient<Database> = createClient(),
): Promise<Board | null> {
  const { data, error } = await client.rpc("public_session_board", { session: sessionId });
  if (error) throw new Error(error.message);
  return (data as unknown as Board | null) ?? null;
}
