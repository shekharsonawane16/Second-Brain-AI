// Navigation configuration shared by the sidebar, mobile drawer and command palette.

import type { LucideIcon } from "lucide-react";
import {
  AlertOctagon, ArrowUp, BarChart3, Bell, BrainCircuit, Calendar as CalendarIcon,
  CalendarClock, CheckCircle2, Crosshair, FolderKanban, Inbox, Layers3, LayoutDashboard,
  Library, ListChecks, NotebookPen, Settings as SettingsIcon, Sparkles, Sunrise,
  Trash2, Wand2
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  soon?: boolean;
  hint?: string;
  exact?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Main",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard, exact: true },
      { href: "/my-day", label: "My Day", icon: Sunrise },
      { href: "/inbox", label: "AI Life Inbox", icon: Inbox },
      { href: "/upcoming", label: "Upcoming", icon: CalendarClock },
      { href: "/all", label: "All Tasks", icon: ListChecks },
      { href: "/critical", label: "Critical Deadlines", icon: AlertOctagon }
    ]
  },
  {
    label: "Organize",
    items: [
      { href: "/notes", label: "Notes", icon: NotebookPen },
      { href: "/knowledge", label: "Knowledge Library", icon: Library },
      { href: "/projects", label: "Projects", icon: FolderKanban },
      { href: "/categories", label: "Categories", icon: Layers3 },
      { href: "/calendar", label: "Calendar", icon: CalendarIcon }
    ]
  },
  {
    label: "Intelligence",
    items: [
      { href: "/assistant", label: "AI Assistant", icon: Sparkles },
      { href: "/memory", label: "AI Memory", icon: BrainCircuit },
      { href: "/planner", label: "Smart Planner", icon: Wand2, soon: true, hint: "Coming soon" },
      { href: "/analytics", label: "Analytics", icon: BarChart3 }
    ]
  },
  {
    label: "Personal",
    items: [
      { href: "/focus", label: "Focus Mode", icon: Crosshair },
      { href: "/completed", label: "Completed", icon: CheckCircle2 },
      { href: "/notifications", label: "Notifications", icon: Bell },
      { href: "/settings", label: "Settings", icon: SettingsIcon },
      { href: "/trash", label: "Trash", icon: Trash2 }
    ]
  }
];

/** Routes that remain available (palette/search/breadcrumbs) without cluttering primary navigation. */
export const EXTRA_NAV_ITEMS: NavItem[] = [
  { href: "/high", label: "High Priority", icon: ArrowUp }
];

const FLAT = [...NAV_GROUPS.flatMap((group) => group.items), ...EXTRA_NAV_ITEMS].filter((item) => !item.soon);

export function pageTitle(pathname: string): string {
  if (pathname.startsWith("/categories/")) return "Category";
  if (pathname.startsWith("/projects/")) return "Project";
  const match = FLAT.find((item) => (item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + "/")));
  return match?.label ?? "Overview";
}

export function breadcrumb(pathname: string): { label: string; href?: string }[] {
  const title = pageTitle(pathname);
  if (pathname.startsWith("/categories/")) {
    return [{ label: "Workspace", href: "/" }, { label: "Categories", href: "/categories" }, { label: "Category" }];
  }
  if (pathname.startsWith("/projects/")) {
    return [{ label: "Workspace", href: "/" }, { label: "Projects", href: "/projects" }, { label: "Project" }];
  }
  if (title === "Overview") return [{ label: "Workspace" }];
  return [{ label: "Workspace", href: "/" }, { label: title }];
}
