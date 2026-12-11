"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3, CalendarCheck, ClipboardList, Inbox, KanbanSquare, MessageSquareText, RefreshCw, Settings, Sparkles, Users,
  type LucideIcon,
} from "lucide-react";
import type { NavItem } from "@/lib/roles";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  "/aujourdhui": CalendarCheck, "/pipeline": KanbanSquare, "/comptes": Users, "/relances": RefreshCw,
  "/releve": ClipboardList, "/leads": Inbox, "/dashboard": BarChart3, "/analyste": MessageSquareText,
  "/agents": Sparkles, "/parametres": Settings,
};

/** Menu filtré par rôle (la liste est calculée côté serveur). */
export function NavRole({ items }: { items: Pick<NavItem, "href" | "label">[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Navigation principale" className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
      {items.map((i) => {
        const active = pathname === i.href || pathname.startsWith(`${i.href}/`);
        const Icon = ICONS[i.href] ?? Users;
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
              active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
