/**
 * Kiosk mode (DESIGN §4.2b) helpers. The exit PIN lives in sessionStorage, so it
 * is gone when the tablet's tab closes, and never leaves the device.
 */

export const KIOSK_RESET_MS = 10_000;

export const kioskPinKey = (sessionId: string) => `dinq:kiosk-pin:${sessionId}`;

/** A PIN is exactly 4 digits. */
export function isValidPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

/** Problem with a new PIN + its confirmation, or null when it can be saved. */
export function pinSetupError(pin: string, confirm: string): string | null {
  if (!isValidPin(pin)) return "Use exactly 4 digits";
  if (confirm !== pin) return "The two PINs don't match";
  return null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readPin(storage: StorageLike | null | undefined, sessionId: string): string | null {
  try {
    const v = storage?.getItem(kioskPinKey(sessionId)) ?? null;
    return v && isValidPin(v) ? v : null;
  } catch {
    return null;
  }
}

export function savePin(storage: StorageLike | null | undefined, sessionId: string, pin: string): void {
  try {
    storage?.setItem(kioskPinKey(sessionId), pin);
  } catch {
    // storage blocked: the PIN only lives in memory for this page
  }
}

export function clearPin(storage: StorageLike | null | undefined, sessionId: string): void {
  try {
    storage?.removeItem(kioskPinKey(sessionId));
  } catch {
    // ignore
  }
}

/** Kiosk levels: 2.0–5.0 in 0.5 steps with the join form's descriptions. */
export const KIOSK_LEVELS: { value: number; label: string }[] = [
  { value: 2, label: "New to the game" },
  { value: 2.5, label: "Learning the basics" },
  { value: 3, label: "Can rally, learning the kitchen" },
  { value: 3.5, label: "Consistent dinks, can sustain rallies" },
  { value: 4, label: "Placement and strategy" },
  { value: 4.5, label: "Strong all-court game" },
  { value: 5, label: "Tournament level" },
];
