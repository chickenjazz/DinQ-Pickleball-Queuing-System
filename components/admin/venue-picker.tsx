"use client";

import { useSyncExternalStore } from "react";

import { useStaff } from "./admin-gate";

const KEY = "dinq.admin.venue";
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The venue the organizer is working on (remembered on this device). */
export function useCurrentVenue() {
  const { venues } = useStaff();
  const stored = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(KEY),
    () => null,
  );
  const venue = venues.find((v) => v.id === stored) ?? venues[0];
  const setVenue = (id: string) => {
    window.localStorage.setItem(KEY, id);
    listeners.forEach((l) => l());
  };
  return { venue, venues, setVenue };
}

export function VenuePicker() {
  const { venue, venues, setVenue } = useCurrentVenue();
  if (venues.length < 2) return <span className="text-lg font-semibold">{venue.name}</span>;
  return (
    <label className="flex items-center gap-2 text-lg font-semibold">
      <span className="sr-only">Venue</span>
      <select
        value={venue.id}
        onChange={(e) => setVenue(e.target.value)}
        className="h-11 rounded-lg border bg-card px-3 text-base"
      >
        {venues.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}
