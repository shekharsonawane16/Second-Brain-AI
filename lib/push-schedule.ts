import { daysRemaining } from "./priority.ts";
import {
  EMAIL_REMINDER_DAYS,
  isReminderDayAllowed,
  type ReminderPreferences
} from "./reminders.ts";

export const DEFAULT_PUSH_SLOTS = ["06:00", "12:00", "18:00"] as const;
export const PUSH_SLOT_WINDOW_MIN = 45;
export const DEADLINE_REMINDER_START_MINUTE = 9 * 60;
export const PUSH_MAX_ATTEMPTS = 3;
export const PUSH_CLAIM_LEASE_MS = 2 * 60 * 1000;

const PUSH_DEADLINE_DAY_SET = new Set<number>(EMAIL_REMINDER_DAYS);
const SLOT_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface PushPreferences extends ReminderPreferences {
  push_enabled?: boolean | null;
  daily_summary?: boolean | null;
  push_slots?: string[] | null;
}

export interface LocalClock {
  date: string;
  minutes: number;
}

export interface PushTaskLike {
  status: string;
  archived?: boolean | null;
  trashed_at?: string | null;
  deadline_date?: string | null;
}

export interface NotificationLogLike {
  status?: string | null;
  attempts?: number | null;
  updated_at?: string | null;
}

export type ClaimDecision = "send" | "duplicate" | "in_flight" | "exhausted";

export function localClock(timezone?: string | null, now: Date = new Date()): LocalClock {
  const tz = typeof timezone === "string" && timezone.trim() ? timezone.trim() : "Asia/Kolkata";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(now);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0);
    const date = `${get("year")}-${String(get("month")).padStart(2, "0")}-${String(get("day")).padStart(2, "0")}`;
    const hour = get("hour") % 24;
    return { date, minutes: hour * 60 + get("minute") };
  } catch {
    if (tz !== "Asia/Kolkata") return localClock("Asia/Kolkata", now);
    const date = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
    return { date, minutes: now.getUTCHours() * 60 + now.getUTCMinutes() };
  }
}

export function slotMinutes(slot: string): number | null {
  const match = SLOT_RE.exec(slot.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function normalizePushSlots(slots: unknown): string[] {
  const raw = Array.isArray(slots) ? slots : [];
  const valid = raw
    .filter((slot): slot is string => typeof slot === "string" && slotMinutes(slot) !== null)
    .map((slot) => slot.trim());
  const unique = [...new Set(valid)].sort((a, b) => (slotMinutes(a) || 0) - (slotMinutes(b) || 0));
  return unique.length ? unique : [...DEFAULT_PUSH_SLOTS];
}

export function isSummarySlotDue(
  minutes: number,
  slot: string,
  windowMinutes = PUSH_SLOT_WINDOW_MIN
): boolean {
  const start = slotMinutes(slot);
  if (start === null) return false;
  return minutes >= start && minutes < start + windowMinutes;
}

export function isDeadlineWindowOpen(minutes: number): boolean {
  return minutes >= DEADLINE_REMINDER_START_MINUTE;
}

export function isPushChannelEnabled(prefs: PushPreferences | null | undefined): boolean {
  return prefs?.enabled !== false && prefs?.push_enabled !== false;
}

export function isPushSummaryEnabled(prefs: PushPreferences | null | undefined): boolean {
  return isPushChannelEnabled(prefs) && prefs?.daily_summary !== false;
}

export function isPushTaskActive(task: PushTaskLike): boolean {
  return (
    task.status !== "completed" &&
    task.status !== "cancelled" &&
    task.archived !== true &&
    !task.trashed_at
  );
}

export function deadlineReminderDaysForTask(
  task: PushTaskLike,
  today: string,
  prefs: PushPreferences | null | undefined
): number | null {
  if (!isPushChannelEnabled(prefs) || !isPushTaskActive(task) || !task.deadline_date) return null;
  const days = daysRemaining(task.deadline_date, today);
  if (days === null || !PUSH_DEADLINE_DAY_SET.has(days)) return null;
  return isReminderDayAllowed(prefs, days) ? days : null;
}

export function deadlinePushDedupeKey(taskId: string, deadlineDate: string, daysBefore: number): string {
  return `push:deadline:${taskId}:${deadlineDate}:${daysBefore}`;
}

export function summaryPushDedupeKey(localDate: string, slot: string): string {
  return `push:${localDate}:${slot}`;
}

export function claimDecision(
  log: NotificationLogLike | null | undefined,
  nowMs: number = Date.now(),
  maxAttempts: number = PUSH_MAX_ATTEMPTS,
  leaseMs: number = PUSH_CLAIM_LEASE_MS
): ClaimDecision {
  if (!log) return "send";
  const attempts = Number(log.attempts || 0);
  if (log.status === "sent" || log.status === "skipped") return "duplicate";
  if (attempts >= maxAttempts) return "exhausted";
  if (log.status === "pending") {
    const updatedMs = Date.parse(log.updated_at || "");
    if (Number.isFinite(updatedMs) && nowMs - updatedMs < leaseMs) return "in_flight";
  }
  return "send";
}

export function nextAttemptStatus(
  attempts: number,
  maxAttempts: number = PUSH_MAX_ATTEMPTS
): "pending" | "failed" {
  return attempts >= maxAttempts ? "failed" : "pending";
}
