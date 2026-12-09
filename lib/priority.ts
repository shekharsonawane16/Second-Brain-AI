// ── TaskFlow Automatic Priority Engine ────────────────────────
// Single source of truth for deadline → priority. Used by dashboard,
// lists, search, calendar, analytics and notifications.
//This file contains the logic that automatically calculates a task's priority based on its deadline.
// Rules (calendar days, user's local date in their timezone):
//   overdue (<0)            → critical
//   due today (0)            → critical
//   1–4 days remaining       → critical
//   5–10 days remaining      → high
//   >10 days remaining       → normal
//   no deadline              → normal

import type { Priority, Task } from "./types";

/** yyyy-MM-dd for "today" in the given IANA timezone. */
export function todayString(timezone?: string): string {
  try {
    const tz = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
    // en-CA yields yyyy-MM-dd
    return new Intl.DateTimeFormat("en-CA", {//canadian english date format yyyy-mm-dd
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  } catch {
    const d = new Date();
    const m = `${d.getMonth() + 1}`.padStart(2, "0");
    const day = `${d.getDate()}`.padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  }
}

/** Parse yyyy-MM-dd as UTC-midnight ms (calendar-day safe). */
export function parseDay(s: string): number { //parsedate: converts a date into a number milliseconds since epoch in UTC 1 january 1970
  const [y, m, d] = s.split("-").map(Number);//map(number) converts each text into a number [2026,12,8]
  return Date.UTC(y, m - 1, d);// converts the date into milliseconds since epoch in UTC 1 january 1970
}

/** Calendar-day difference: deadline − today. Null when no deadline. */
//calculate days left for a task to be completed
export function daysRemaining(deadline: string | null | undefined, today?: string, timezone?: string): number | null { // | union type
  if (!deadline) return null;
  const t = today ?? todayString(timezone);//?? nullish coalescing operator:provides default values if today is null or undefined, use todayString(timezone)
  return Math.round((parseDay(deadline) - parseDay(t)) / 86400000);// parseday(deadline): converts deadline into millisecond , parseday(t): converts todays date into millisecond, 86400000: one day millisecond - 24*60*60*1000
}

//Decide the priorituy
export function priorityForDays(days: number | null): Priority {
  if (days === null || days === undefined) return "normal";
  if (days <= 4) return "critical"; // covers overdue, today, 1–4
  if (days <= 10) return "high";
  return "normal";
}

export interface PriorityResult {
  priority: Priority;
  daysRemaining: number | null;
  overdue: boolean;
  label: string;
}

export function calculatePriority(
  deadline: string | null | undefined,
  today?: string,
  timezone?: string
): PriorityResult {
  const days = daysRemaining(deadline, today, timezone);//calculate number of days
  const priority = priorityForDays(days);//determines critical, high or normal
  const overdue = days !== null && days < 0;
  return { priority, daysRemaining: days, overdue, label: deadlineLabel(days) };//generate a human readable deadline msg

}

//generate a human readable deadline msg
export function deadlineLabel(days: number | null): string {
  if (days === null || days === undefined) return "No deadline";
  if (days < 0) {
    const n = Math.abs(days);
    return n === 1 ? "Overdue by 1 day" : `Overdue by ${n} days`;//ternary operator
  }
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
}

/** Recompute priority for a task object (pure). */
//update a task's priority
export function withRecalculatedPriority<T extends Pick<Task, "deadline_date" | "priority">>(
  task: T, //T generic type
  today?: string,
  timezone?: string
): T {
  const { priority } = calculatePriority(task.deadline_date, today, timezone);
  if (task.priority === priority) return task;
  return { ...task, priority };//... spread operator; copeis exixting task into new obj 
}

const PRIORITY_RANK: Record<Priority, number> = { critical: 0, high: 1, normal: 2 };// utility; another typescript utility type

/**
 * Urgency sort: overdue+critical first, then high, then normal.
 * Within same priority → earliest deadline → oldest created.
 */

//sorts task by urgency
export function compareByUrgency(
  a: Pick<Task, "priority" | "deadline_date" | "created_at" | "status"> & { __days?: number | null },
  b: Pick<Task, "priority" | "deadline_date" | "created_at" | "status"> & { __days?: number | null }
): number {
  const aDone = a.status === "completed" ? 1 : 0;
  const bDone = b.status === "completed" ? 1 : 0;
  if (aDone !== bDone) return aDone - bDone;
  const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (pr !== 0) return pr;
  const ad = a.deadline_date ?? "9999-12-31";//?? provides default values
  const bd = b.deadline_date ?? "9999-12-31";
  if (ad !== bd) return ad < bd ? -1 : 1;
  return a.created_at < b.created_at ? -1 : 1;
}

/** Is the task's calendar day now overdue relative to today? */
//checks a task is overdue (Passed) 
export function isOverdue(deadline: string | null | undefined, today?: string, timezone?: string): boolean {
  const d = daysRemaining(deadline, today, timezone);
  return d !== null && d < 0;
}
