"use client";

import { DropdownMenu as M } from "radix-ui";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Small dropdown menu (Radix) with tablet-sized items. */
export function Menu({
  trigger,
  children,
  label,
  align = "end",
}: {
  trigger: ReactNode;
  children: ReactNode;
  label: string;
  align?: "start" | "end";
}) {
  return (
    <M.Root modal={false}>
      <M.Trigger asChild aria-label={label}>
        {trigger}
      </M.Trigger>
      <M.Portal>
        <M.Content
          align={align}
          sideOffset={4}
          className="z-50 min-w-52 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

const itemCls =
  "flex h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-base outline-none select-none data-[highlighted]:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

export function MenuItem({
  children,
  onSelect,
  danger,
  disabled,
}: {
  children: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <M.Item disabled={disabled} onSelect={onSelect} className={cn(itemCls, danger && "text-danger")}>
      {children}
    </M.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</M.Label>;
}

export function MenuSeparator() {
  return <M.Separator className="my-1 h-px bg-border" />;
}

export function SubMenu({ label, children, disabled }: { label: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <M.Sub>
      <M.SubTrigger disabled={disabled} className={cn(itemCls, "justify-between")}>
        {label} <span aria-hidden>›</span>
      </M.SubTrigger>
      <M.Portal>
        <M.SubContent className="z-50 min-w-44 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
          {children}
        </M.SubContent>
      </M.Portal>
    </M.Sub>
  );
}
