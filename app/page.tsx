"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon, ArrowRight, ArrowUpRight, CalendarClock, CheckCircle2, Clock3, Crosshair,
  FolderKanban, Library, ListChecks, NotebookPen, Plus, RotateCcw, Search, SlidersHorizontal,
  Sparkles, Sunrise, TrendingUp, X, Zap
} from "lucide-react";
import { useStore } from "@/lib/store";
import { compareByUrgency, deadlineLabel, daysRemaining } from "@/lib/priority";
import { greetingForHour, cn } from "@/lib/utils";
import { PriorityBadge } from "@/components/priority-badge";
import { TaskRow } from "@/components/task-row";
import { EmptyState, SkeletonList } from "@/components/empty-state";
import type { Task } from "@/lib/types";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";

function StatCard({
  href, label, value, sub, icon: Icon
}: {
  href: string;
  label: string;
  value: string | number;
  sub: string;
  icon: typeof Plus;
}) {
  return (
    <Link href={href} className="stat-card card card-hover group p-4">
      <div className="relative z-[1] flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-foreground md:text-[28px]">{value}</p>
          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{sub}</p>
        </div>
        <span className="icon-tile h-9 w-9 !rounded-xl border-0"><Icon size={16} /></span>
      </div>
      <ArrowUpRight size={14} className="absolute bottom-3.5 right-3.5 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
    </Link>
  );
}

const WIDGETS = [
  { id: "focus", label: "Today's focus" },
  { id: "upcoming", label: "Upcoming deadlines" },
  { id: "weekly", label: "Weekly summary" },
  { id: "sections", label: "Sections" },
  { id: "activity", label: "Recent activity" }
] as const;
type WidgetId = typeof WIDGETS[number]["id"];

function useDashboardWidgets() {
  const [hidden, setHidden] = useState<WidgetId[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem("sb:dashboard:hidden");
      if (!raw) return;
      const parsed = JSON.parse(raw) as string[];
      // Older builds used "chart" for the weekly trend widget.
      setHidden(parsed.map((id) => (id === "chart" ? "weekly" : id)).filter((id): id is WidgetId => WIDGETS.some((w) => w.id === id)));
    } catch { /* ignore */ }
  }, []);
  const toggle = (id: WidgetId) => {
    setHidden((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem("sb:dashboard:hidden", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  return { hidden, toggle, isVisible: (id: WidgetId) => !hidden.includes(id) };
}

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (!then) return "";
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

interface Activity {
  key: string;
  kind: "created" | "completed" | "updated";
  task: Task;
  at: string;
}

export default function OverviewPage() {
  const {
    ready, user, tasks, categories, projects, smartNotes, savedLinks, focusSessions,
    todayStr, settings, openQuickAdd, setDetailTaskId, setPaletteOpen
  } = useStore();
  const { hidden, toggle, isVisible } = useDashboardWidgets();
  const [customize, setCustomize] = useState(false);

  const data = useMemo(() => {
    const live = tasks.filter((t) => !t.trashed_at && !t.archived);
    const active = live.filter((t) => t.status !== "completed" && t.status !== "cancelled");
    const sortedActive = [...active].sort(compareByUrgency);
    const dueToday = active.filter((t) => t.deadline_date === todayStr);
    const overdue = sortedActive.filter((t) => t.deadline_date && t.deadline_date < todayStr);
    const critical = active.filter((t) => t.priority === "critical");
    const todayList = sortedActive.filter((t) => (t.deadline_date && t.deadline_date <= todayStr) || t.is_today_focus).slice(0, 6);
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    const twoWeeksAgo = new Date(Date.now() - 14 * 86400000).toISOString();
    const doneWeek = live.filter((t) => t.status === "completed" && (t.completed_at || "") >= weekAgo);
    const donePrevWeek = live.filter((t) => t.status === "completed" && (t.completed_at || "") >= twoWeeksAgo && (t.completed_at || "") < weekAgo);
    const createdWeek = live.filter((t) => (t.created_at || "") >= weekAgo);
    const doneAll = live.filter((t) => t.status === "completed").length;
    const rate = live.length ? Math.round((doneAll / live.length) * 100) : 0;
    const upcoming7 = sortedActive.filter((t) => {
      const d = daysRemaining(t.deadline_date, todayStr);
      return d !== null && d >= 1 && d <= 7;
    }).slice(0, 6);
    const days: { day: string; done: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const count = live.filter((t) => (t.completed_at || "").slice(0, 10) === d).length;
      days.push({ day: new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short" }), done: count });
    }
    const focusSecondsWeek = focusSessions
      .filter((f) => (f.started_at || "") >= weekAgo)
      .reduce((sum, f) => sum + (f.duration_seconds || 0), 0);
    const perCat = categories.filter((c) => !c.archived).map((c) => {
      const ct = live.filter((t) => t.category_id === c.id);
      const done = ct.filter((t) => t.status === "completed").length;
      const act = ct.filter((t) => t.status !== "completed" && t.status !== "cancelled");
      const od = act.filter((t) => t.deadline_date && t.deadline_date < todayStr).length;
      const cr = act.filter((t) => t.priority === "critical").length;
      return { cat: c, total: ct.length, done, active: act.length, overdue: od, critical: cr, pct: ct.length ? Math.round((done / ct.length) * 100) : 0 };
    });

    const events: Activity[] = [];
    for (const t of live) {
      if (t.created_at) events.push({ key: `${t.id}:created`, kind: "created", task: t, at: t.created_at });
      if (t.status === "completed" && t.completed_at) events.push({ key: `${t.id}:completed`, kind: "completed", task: t, at: t.completed_at });
      if (t.status !== "completed" && t.updated_at && t.created_at && new Date(t.updated_at).getTime() - new Date(t.created_at).getTime() > 60000) {
        events.push({ key: `${t.id}:updated`, kind: "updated", task: t, at: t.updated_at });
      }
    }
    events.sort((a, b) => (a.at < b.at ? 1 : -1));

    return {
      live, active, dueToday, overdue, critical, todayList, doneWeek, donePrevWeek, createdWeek,
      rate, upcoming7, days, perCat, doneAll, events: events.slice(0, 7), focusSecondsWeek,
      focusWeekMinutes: Math.round(focusSecondsWeek / 60)
    };
  }, [tasks, categories, focusSessions, todayStr]);

  if (!ready) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-44 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-28" />)}</div>
        <SkeletonList rows={5} />
      </div>
    );
  }

  const hour = new Date().getHours();
  const name = settings.display_name || user?.display_name || "there";
  const todayLabel = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: settings.timezone });
  const greeting = greetingForHour(hour);
  const focusMinutesToday = Math.round(
    focusSessions.filter((f) => new Date(f.started_at).toDateString() === new Date().toDateString()).reduce((s, f) => s + f.duration_seconds, 0) / 60
  );
  const nextUrgent = data.overdue[0] || data.dueToday.sort(compareByUrgency)[0] || data.active[0];
  const weeklyBest = [...data.days].sort((a, b) => b.done - a.done)[0];
  const weeklyDelta = data.doneWeek.length - data.donePrevWeek.length;

  let insightTitle = "Your workspace is clear";
  let insightBody = "Nothing urgent is competing for your attention. Add a task or capture a thought to plan your next step.";
  let insightHref = "/all";
  let insightCta = "View all tasks";
  if (data.overdue.length > 0 && nextUrgent) {
    insightTitle = "Protect your momentum";
    insightBody = `${data.overdue.length} overdue task${data.overdue.length === 1 ? "" : "s"} need a decision. Start with “${nextUrgent.title}” before adding anything new.`;
    insightHref = "/critical";
    insightCta = "Open critical deadlines";
  } else if (data.dueToday.length > 0 && nextUrgent) {
    insightTitle = "Make today count";
    insightBody = `${data.dueToday.length} task${data.dueToday.length === 1 ? "" : "s"} land today. Your clearest next move is “${nextUrgent.title}”.`;
    insightHref = "/my-day";
    insightCta = "Open My Day";
  } else if (data.active.length > 0 && nextUrgent) {
    insightTitle = "Your next best step";
    insightBody = `No overdue work. Pick up “${nextUrgent.title}” next to keep your active workload moving.`;
    insightHref = "/all";
    insightCta = "View all tasks";
  }

  return (
    <div className="space-y-5">
      {/* Hero */}
      <section className="hero-panel card p-5 md:p-6">
        <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-center">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-violet-700 dark:text-violet-300">Overview</p>
            <h1 className="mt-2 text-[26px] font-bold leading-tight tracking-[-0.03em] text-foreground md:text-[34px]">
              {greeting}, {name}.
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">{todayLabel}</p>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
              <button
                onClick={() => setPaletteOpen(true)}
                className="flex h-11 w-full max-w-md items-center gap-2.5 rounded-xl border border-border bg-card/70 px-3.5 text-left text-sm text-muted-foreground shadow-sm transition hover:border-violet-500/50 hover:bg-card hover:text-foreground"
                aria-label="Global search"
              >
                <Search size={16} className="shrink-0 text-violet-700 dark:text-violet-300" />
                <span className="flex-1 truncate">Search tasks, notes, projects and more…</span>
                <span className="kbd hidden sm:inline-flex">Ctrl K</span>
              </button>
              <button onClick={() => openQuickAdd()} className="btn-primary flex h-11 shrink-0 items-center justify-center gap-1.5">
                <Plus size={16} /> Quick Add task
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><Clock3 size={12} /> {focusMinutesToday}m focused today</span>
              <span className="inline-flex items-center gap-1.5"><ListChecks size={12} /> {data.live.length} total task{data.live.length === 1 ? "" : "s"}</span>
              <Link href="/my-day" className="inline-flex items-center gap-1 font-semibold text-violet-700 transition hover:text-violet-800 hover:underline dark:text-violet-300 dark:hover:text-violet-200">Plan My Day <ArrowRight size={11} /></Link>
            </div>
          </div>

          <div className="flex items-center gap-4 rounded-2xl border border-border bg-card/70 p-3.5 pr-5 shadow-sm backdrop-blur-sm">
            <div
              className="relative flex h-[86px] w-[86px] shrink-0 items-center justify-center rounded-full"
              style={{ background: `conic-gradient(hsl(var(--accent)) ${Math.min(100, data.rate) * 3.6}deg, hsl(var(--border)) 0deg)` }}
              role="img"
              aria-label={`${data.rate}% task completion rate`}
            >
              <div className="flex h-[68px] w-[68px] flex-col items-center justify-center rounded-full border border-border bg-card">
                <span className="text-xl font-bold text-foreground">{data.rate}%</span>
                <span className="text-[8px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">complete</span>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-violet-700 dark:text-violet-300">Completion rate</p>
              <p className="mt-1 text-sm font-semibold text-foreground">{data.doneAll} of {data.live.length} tasks</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">One clear view of your progress.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Key stats — no duplicates elsewhere */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard href="/all" label="Active tasks" value={data.active.length} sub="Open and in progress" icon={ListChecks} />
        <StatCard href="/my-day" label="Due today" value={data.dueToday.length} sub="Deadline is today" icon={Sunrise} />
        <StatCard href="/critical" label="Overdue" value={data.overdue.length} sub={data.overdue.length ? "Needs attention first" : "Nothing overdue"} icon={AlertOctagon} />
        <StatCard href="/critical" label="Critical" value={data.critical.length} sub="Due within 4 days" icon={CalendarClock} />
      </div>

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-muted-foreground">Your day</h2>
        <div className="relative">
          <button onClick={() => setCustomize((v) => !v)} className="chip" aria-expanded={customize}>
            <SlidersHorizontal size={12} /> Customize
          </button>
          {customize && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setCustomize(false)} />
              <div className="card fade-in absolute right-0 z-50 mt-2 w-60 p-2 shadow-soft">
                <div className="flex items-center justify-between px-2 py-1">
                  <p className="text-xs font-semibold">Dashboard widgets</p>
                  <button onClick={() => setCustomize(false)} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Close"><X size={13} /></button>
                </div>
                {WIDGETS.map((w) => (
                  <label key={w.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-muted">
                    <input type="checkbox" checked={!hidden.includes(w.id)} onChange={() => toggle(w.id)} className="h-3.5 w-3.5 accent-violet-500" />
                    {w.label}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        {isVisible("focus") && (
          <section className={cn("card p-4 md:p-5", isVisible("upcoming") ? "xl:col-span-3" : "xl:col-span-5")}>
            <div className="mb-3.5 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="icon-tile h-9 w-9"><Sunrise size={16} /></span>
                <div>
                  <h2 className="section-title text-foreground">Today&apos;s Focus</h2>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">Due today, overdue and focus picks</p>
                </div>
              </div>
              <Link href="/my-day" className="mt-1 flex items-center gap-1 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300">Open My Day <ArrowRight size={12} /></Link>
            </div>
            {data.todayList.length === 0 ? (
              <EmptyState icon={CheckCircle2} title="Nothing demanding today" body="No overdue tasks, nothing due today, and no focus picks yet." action={<button className="btn-primary" onClick={() => openQuickAdd()}>Quick Add task</button>} />
            ) : (
              <div className="space-y-1.5">
                {data.todayList.map((t) => <TaskRow key={t.id} task={t} />)}
              </div>
            )}
          </section>
        )}

        <div className={cn("space-y-4", isVisible("focus") ? "xl:col-span-2" : "xl:col-span-5")}>
          {/* AI insight — derived entirely from live workspace data */}
          <section className="card relative overflow-hidden border-violet-400/20 p-4 md:p-5">
            <div className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-fuchsia-500/15 blur-3xl" />
            <div className="relative flex items-start gap-3">
              <span className="icon-tile h-9 w-9"><Sparkles size={16} /></span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="section-title text-foreground">AI Insight</h2>
                  <span className="rounded-full border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-violet-700 dark:border-violet-400/25 dark:text-violet-300">Live data</span>
                </div>
                <p className="mt-2 text-sm font-semibold leading-snug text-foreground">{insightTitle}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{insightBody}</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Link href={insightHref} className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300">{insightCta} <ArrowRight size={12} /></Link>
                  <Link href="/assistant" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition hover:text-foreground">Ask AI Assistant <Sparkles size={11} /></Link>
                </div>
              </div>
            </div>
          </section>

          {isVisible("upcoming") && (
            <section className="card p-4 md:p-5">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="icon-tile h-9 w-9"><CalendarClock size={16} /></span>
                  <div>
                    <h2 className="section-title text-foreground">Upcoming</h2>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">Next 7 days</p>
                  </div>
                </div>
                <Link href="/upcoming" className="mt-1 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300">View all</Link>
              </div>
              {data.upcoming7.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">Nothing due in the next 7 days.</p>
              ) : (
                <ol className="relative space-y-1 border-l border-dashed border-border pl-4">
                  {data.upcoming7.map((t) => (
                    <li key={t.id} className="relative">
                      <span className={cn("absolute -left-[21px] top-3 h-2 w-2 rounded-full ring-4 ring-card",
                        t.priority === "critical" ? "bg-red-600 dark:bg-red-400" : t.priority === "high" ? "bg-amber-600 dark:bg-amber-400" : "bg-slate-500 dark:bg-slate-400")} />
                      <button onClick={() => setDetailTaskId(t.id)} className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm transition hover:bg-muted">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{t.title}</span>
                          <span className="text-[11px] text-muted-foreground">{t.deadline_date} · {deadlineLabel(daysRemaining(t.deadline_date, todayStr))}</span>
                        </span>
                        <PriorityBadge priority={t.priority} size="xs" />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {isVisible("weekly") && (
          <section className="card p-4 md:p-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="icon-tile h-9 w-9"><TrendingUp size={16} /></span>
                <div>
                  <h2 className="section-title text-foreground">Weekly Summary</h2>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">Last 7 days · your real activity</p>
                </div>
              </div>
              <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", weeklyDelta > 0 ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : weeklyDelta < 0 ? "bg-amber-500/12 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground")}>
                {weeklyDelta > 0 ? `+${weeklyDelta} vs prior week` : weeklyDelta < 0 ? `${weeklyDelta} vs prior week` : "Steady pace"}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-border/80 bg-muted/35 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Completed</p>
                <p className="mt-1 text-xl font-bold text-foreground">{data.doneWeek.length}</p>
              </div>
              <div className="rounded-xl border border-border/80 bg-muted/35 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Added</p>
                <p className="mt-1 text-xl font-bold text-foreground">{data.createdWeek.length}</p>
              </div>
              <div className="rounded-xl border border-border/80 bg-muted/35 p-2.5">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Focus time</p>
                <p className="mt-1 text-xl font-bold text-foreground">{data.focusWeekMinutes}m</p>
              </div>
            </div>
            <div className="mt-3 h-36">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.days}>
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: "rgba(139,92,246,0.08)" }}
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 12,
                      fontSize: 12,
                      color: "hsl(var(--foreground))",
                      boxShadow: "0 8px 24px rgba(0,0,0,.16)"
                    }}
                    labelStyle={{ color: "hsl(var(--muted-foreground))", fontWeight: 600 }}
                    itemStyle={{ color: "hsl(var(--foreground))" }}
                  />
                  <Bar dataKey="done" name="Completed" fill="hsl(var(--accent))" radius={[5, 5, 2, 2]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {weeklyBest && weeklyBest.done > 0 && (
              <p className="mt-1 text-[11px] text-muted-foreground">Best day: <span className="font-medium text-foreground">{weeklyBest.day}</span> with {weeklyBest.done} completed.</p>
            )}
          </section>
        )}

        {isVisible("activity") && (
          <section className="card p-4 md:p-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="icon-tile h-9 w-9"><RotateCcw size={16} /></span>
                <div>
                  <h2 className="section-title text-foreground">Recent Activity</h2>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">Latest changes across your tasks</p>
                </div>
              </div>
            </div>
            {data.events.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Create and complete tasks to see your activity here.</p>
            ) : (
              <ul className="space-y-0.5">
                {data.events.map((e) => (
                  <li key={e.key}>
                    <button onClick={() => setDetailTaskId(e.task.id)} className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left transition hover:bg-muted">
                      <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg",
                        e.kind === "completed" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : e.kind === "created" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300")}>
                        {e.kind === "completed" ? <CheckCircle2 size={13} /> : e.kind === "created" ? <Plus size={13} /> : <RotateCcw size={12} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs">
                          <span className="text-muted-foreground">{e.kind === "completed" ? "Completed " : e.kind === "created" ? "Created " : "Updated "}</span>
                          <span className="font-medium text-foreground">{e.task.title}</span>
                        </span>
                        <span className="text-[10px] text-muted-foreground">{relativeTime(e.at)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {isVisible("sections") && (
        <section className="card p-4 md:p-5">
          <div className="mb-3.5 flex items-start justify-between gap-3">
            <div>
              <h2 className="section-title text-foreground">Sections</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Progress across your life areas</p>
            </div>
            <Link href="/categories" className="mt-1 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300">Manage sections</Link>
          </div>
          {data.perCat.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No sections yet.</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {data.perCat.map(({ cat, total, done, active, overdue, critical, pct }) => (
                <Link key={cat.id} href={`/categories/${cat.id}`} className="card-hover rounded-2xl border border-border/80 bg-muted/25 p-3.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: cat.color }} />
                    <p className="truncate text-sm font-semibold text-foreground">{cat.name}</p>
                    <span className="ml-auto text-[11px] text-muted-foreground">{done}/{total}</span>
                  </div>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: cat.color }} />
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">{active} active{overdue > 0 && ` · ${overdue} overdue`}{critical > 0 && ` · ${critical} critical`}</p>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Compact workspace shortcuts */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {[
          { href: "/notes", label: "Notes", count: smartNotes.filter((n) => !n.archived && !n.trashed_at).length, icon: NotebookPen, tone: "text-violet-700 dark:text-violet-300" },
          { href: "/projects", label: "Projects", count: projects.filter((p) => !p.archived && !p.trashed_at && p.status !== "completed").length, icon: FolderKanban, tone: "text-indigo-700 dark:text-indigo-300" },
          { href: "/knowledge", label: "Knowledge", count: savedLinks.filter((l) => !l.archived && !l.trashed_at).length, icon: Library, tone: "text-cyan-700 dark:text-cyan-300" },
          { href: "/focus", label: "Focus", count: `${focusMinutesToday}m`, icon: Crosshair, tone: "text-fuchsia-700 dark:text-fuchsia-300" }
        ].map((item) => (
          <Link key={item.href} href={item.href} className="card card-hover group flex items-center gap-3 p-3">
            <span className={cn("icon-tile h-9 w-9", item.tone)}><item.icon size={16} /></span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5"><span className="text-sm font-semibold text-foreground">{item.label}</span><span className="text-xs font-bold text-foreground">{item.count}</span></span>
              <span className="block truncate text-[10px] text-muted-foreground">Open workspace</span>
            </span>
            <ArrowUpRight size={13} className="text-muted-foreground opacity-0 transition group-hover:opacity-100" />
          </Link>
        ))}
      </div>
    </div>
  );
}
