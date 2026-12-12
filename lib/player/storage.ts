/** Small, failure-tolerant localStorage helpers (private mode can throw). */
const NAME_KEY = "dinq:name";
const tokenKey = (sessionId: string) => `dinq:token:${sessionId}`;

function get(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

export const rememberedName = () => get(NAME_KEY) ?? "";
export const rememberName = (name: string) => set(NAME_KEY, name.trim());

/** The last join token this device used for a session, so "Rejoin" works from /s. */
export const rememberedToken = (sessionId: string) => get(tokenKey(sessionId));
export const rememberToken = (sessionId: string, token: string) => set(tokenKey(sessionId), token);

/** Declined stacks already explained with a toast on this device. */
const declinedKey = (stackId: string) => `dinq:declined:${stackId}`;
export const isDeclinedAcknowledged = (stackId: string) => get(declinedKey(stackId)) === "1";
export const acknowledgeDeclined = (stackId: string) => set(declinedKey(stackId), "1");
