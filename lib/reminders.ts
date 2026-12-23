// Pure email-reminder helpers shared by the server job, UI copy and tests.

export const EMAIL_REMINDER_DAYS = [7, 3, 1, 0] as const;

export interface ReminderSlot {
  daysBefore: number;
  reminderDate: string;
}

/** Subtract calendar days from a yyyy-MM-dd date without timezone drift. */
export function subtractCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - days);
  const mm = `${dt.getUTCMonth() + 1}`.padStart(2, "0");
  const dd = `${dt.getUTCDate()}`.padStart(2, "0");
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

export function reminderSchedule(deadlineDate: string): ReminderSlot[] {
  return EMAIL_REMINDER_DAYS.map((daysBefore) => ({
    daysBefore,
    reminderDate: subtractCalendarDays(deadlineDate, daysBefore)
  }));
}

export function remainingDaysText(daysRemaining: number | null): string {
  if (daysRemaining === null) return "No deadline";
  if (daysRemaining < 0) {
    const n = Math.abs(daysRemaining);
    return n === 1 ? "Overdue by 1 day" : `Overdue by ${n} days`;
  }
  if (daysRemaining === 0) return "Due today";
  if (daysRemaining === 1) return "Due tomorrow";
  return `Due in ${daysRemaining} days`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface ReminderPreferences {
  enabled?: boolean | null;
  days_before?: number[] | null;
  overdue_alerts?: boolean | null;
}

export const DEFAULT_NOTIFICATION_DAYS = [0, 1, 3, 7] as const;

export function isReminderDayAllowed(
  prefs: ReminderPreferences | null | undefined,
  daysBefore: number
): boolean {
  if (prefs?.enabled === false) return false;
  const days = Array.isArray(prefs?.days_before)
    ? prefs.days_before.map(Number).filter((n) => Number.isFinite(n))
    : [...DEFAULT_NOTIFICATION_DAYS];
  return days.includes(daysBefore);
}

export function isOverdueReminderAllowed(prefs: ReminderPreferences | null | undefined): boolean {
  return prefs?.enabled !== false && prefs?.overdue_alerts !== false;
}

export function reminderDedupeKey(taskId: string, deadlineDate: string, daysBefore: number): string {
  return `email:${taskId}:${deadlineDate}:${daysBefore}`;
}

export function overdueReminderDedupeKey(taskId: string, localDate: string): string {
  return `email:overdue:${taskId}:${localDate}`;
}

export function isStaleReminder(input: {
  reminderDate: string;
  deadlineDate: string;
  scheduledFor: string;
  today: string;
  nowMs: number;
  maxLateHours?: number;
}): boolean {
  if (input.deadlineDate < input.today) return true;
  if (input.reminderDate >= input.today) return false;
  const scheduledMs = Date.parse(input.scheduledFor);
  if (!Number.isFinite(scheduledMs)) return true;
  const maxLateMs = (input.maxLateHours ?? 36) * 60 * 60 * 1000;
  return input.nowMs - scheduledMs > maxLateMs;
}

export interface ReminderEmailContentInput {
  title: string;
  deadlineDate: string;
  deadlineTime?: string | null;
  daysRemaining: number | null;
  timezone?: string;
  appUrl?: string;
  displayName?: string;
}

export function buildReminderEmailContent(input: ReminderEmailContentInput): {
  subject: string;
  text: string;
  html: string;
} {
  const time = input.deadlineTime ? input.deadlineTime.slice(0, 5) : "";
  const deadline = `${input.deadlineDate}${time ? ` at ${time}` : ""}`;
  const remaining = remainingDaysText(input.daysRemaining);
  const tz = input.timezone || "Asia/Kolkata";
  const appUrl = (input.appUrl || "http://localhost:3000").replace(/\/$/, "");
  const title = input.title.trim() || "Untitled task";
  const greeting = input.displayName ? `Hi ${input.displayName},` : "Hi,";
  const subject = `${remaining}: ${title}`;

  const text = [
    greeting,
    "",
    `Reminder from Second Brain AI:`,
    `Task: ${title}`,
    `Deadline: ${deadline} (${tz})`,
    `Status: ${remaining}`,
    "",
    `Open Second Brain AI: ${appUrl}/all`
  ].join("\n");

  const safeTitle = escapeHtml(title);
  const safeDeadline = escapeHtml(`${deadline} (${tz})`);
  const safeRemaining = escapeHtml(remaining);
  const safeGreeting = escapeHtml(greeting);

  const html = `<!doctype html>
<html>
  <body style="font-family:Inter,Arial,sans-serif;color:#111827;line-height:1.5">
    <div style="max-width:560px;margin:0 auto;padding:24px">
      <p>${safeGreeting}</p>
      <p>Reminder from <strong>Second Brain AI</strong>:</p>
      <div style="border:1px solid #e5e7eb;border-radius:12px;padding:16px;margin:16px 0">
        <p style="margin:0 0 8px;font-size:16px;font-weight:700">${safeTitle}</p>
        <p style="margin:0 0 4px"><strong>Deadline:</strong> ${safeDeadline}</p>
        <p style="margin:0"><strong>Remaining:</strong> ${safeRemaining}</p>
      </div>
      <p><a href="${escapeHtml(`${appUrl}/all`)}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:10px 16px;border-radius:8px;text-decoration:none">Open Second Brain AI</a></p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}
