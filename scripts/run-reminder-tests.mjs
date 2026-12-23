// Email reminder scheduling and content tests.
import assert from "node:assert/strict";
import {
  EMAIL_REMINDER_DAYS,
  buildReminderEmailContent,
  isOverdueReminderAllowed,
  isReminderDayAllowed,
  isStaleReminder,
  overdueReminderDedupeKey,
  reminderDedupeKey,
  reminderSchedule,
  remainingDaysText,
  subtractCalendarDays
} from "../lib/reminders.ts";

let pass = 0;
let total = 0;

function test(name, fn) {
  total++;
  try {
    fn();
    pass++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    console.log(`FAIL  ${name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

test("default schedule is 7, 3, 1, 0 days", () => {
  assert.deepEqual([...EMAIL_REMINDER_DAYS], [7, 3, 1, 0]);
});

test("schedule dates subtract calendar days across months", () => {
  const slots = reminderSchedule("2026-12-05");
  assert.deepEqual(slots, [
    { daysBefore: 7, reminderDate: "2026-11-28" },
    { daysBefore: 3, reminderDate: "2026-12-02" },
    { daysBefore: 1, reminderDate: "2026-12-04" },
    { daysBefore: 0, reminderDate: "2026-12-05" }
  ]);
});

test("subtractCalendarDays handles leap day", () => {
  assert.equal(subtractCalendarDays("2028-03-01", 1), "2028-02-29");
});

test("remaining day labels are human readable", () => {
  assert.equal(remainingDaysText(0), "Due today");
  assert.equal(remainingDaysText(1), "Due tomorrow");
  assert.equal(remainingDaysText(7), "Due in 7 days");
  assert.equal(remainingDaysText(-2), "Overdue by 2 days");
});

test("reminder email includes title, deadline and remaining days", () => {
  const content = buildReminderEmailContent({
    title: "Submit report",
    deadlineDate: "2026-12-24",
    deadlineTime: "17:00",
    daysRemaining: 7,
    timezone: "Asia/Kolkata",
    appUrl: "https://example.com"
  });
  assert.match(content.subject, /Due in 7 days/);
  assert.match(content.subject, /Submit report/);
  assert.match(content.text, /2026-12-24 at 17:00/);
  assert.match(content.text, /Due in 7 days/);
  assert.match(content.html, /Submit report/);
});

test("reminder email escapes HTML in task title", () => {
  const content = buildReminderEmailContent({
    title: "<script>alert(1)</script>",
    deadlineDate: "2026-12-24",
    daysRemaining: 0
  });
  assert.doesNotMatch(content.html, /<script>alert/);
  assert.match(content.html, /&lt;script&gt;/);
});

test("reminder days respect user preferences", () => {
  assert.equal(isReminderDayAllowed(null, 7), true);
  assert.equal(isReminderDayAllowed({ enabled: false, days_before: [0, 1, 3, 7] }, 0), false);
  assert.equal(isReminderDayAllowed({ enabled: true, days_before: [0, 1, 3] }, 7), false);
  assert.equal(isReminderDayAllowed({ enabled: true, days_before: [] }, 0), false);
  assert.equal(isReminderDayAllowed({ enabled: true, days_before: null }, 3), true);
});

test("overdue reminders respect overdue preference", () => {
  assert.equal(isOverdueReminderAllowed(null), true);
  assert.equal(isOverdueReminderAllowed({ enabled: true, overdue_alerts: true }), true);
  assert.equal(isOverdueReminderAllowed({ enabled: false, overdue_alerts: true }), false);
  assert.equal(isOverdueReminderAllowed({ enabled: true, overdue_alerts: false }), false);
});

test("dedupe keys are stable and distinct", () => {
  assert.equal(reminderDedupeKey("task-1", "2026-12-24", 3), "email:task-1:2026-12-24:3");
  assert.equal(overdueReminderDedupeKey("task-1", "2026-12-25"), "email:overdue:task-1:2026-12-25");
  assert.notEqual(reminderDedupeKey("task-1", "2026-12-24", 0), overdueReminderDedupeKey("task-1", "2026-12-25"));
});

test("stale reminder logic supports daily Hobby cron catch-up", () => {
  const nowMs = Date.parse("2026-12-19T03:30:00.000Z");
  assert.equal(isStaleReminder({
    reminderDate: "2026-12-19",
    deadlineDate: "2026-12-19",
    scheduledFor: "2026-12-19T03:30:00.000Z",
    today: "2026-12-19",
    nowMs
  }), false);
  assert.equal(isStaleReminder({
    reminderDate: "2026-12-18",
    deadlineDate: "2026-12-26",
    scheduledFor: new Date(nowMs - 18.5 * 60 * 60 * 1000).toISOString(),
    today: "2026-12-19",
    nowMs
  }), false);
  assert.equal(isStaleReminder({
    reminderDate: "2026-12-18",
    deadlineDate: "2026-12-26",
    scheduledFor: new Date(nowMs - 48 * 60 * 60 * 1000).toISOString(),
    today: "2026-12-19",
    nowMs
  }), true);
  assert.equal(isStaleReminder({
    reminderDate: "2026-12-18",
    deadlineDate: "2026-12-18",
    scheduledFor: new Date(nowMs - 60 * 60 * 1000).toISOString(),
    today: "2026-12-19",
    nowMs
  }), true);
});

test("overdue reminder email content uses overdue wording", () => {
  const content = buildReminderEmailContent({
    title: "Send invoice",
    deadlineDate: "2026-12-15",
    daysRemaining: -2,
    timezone: "Asia/Kolkata"
  });
  assert.match(content.subject, /Overdue by 2 days/);
  assert.match(content.subject, /Send invoice/);
});

console.log(`\n${pass}/${total} reminder tests passed.`);
process.exit(pass === total ? 0 : 1);
