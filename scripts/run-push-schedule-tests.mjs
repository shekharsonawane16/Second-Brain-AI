import assert from "node:assert/strict";
import {
  claimDecision,
  deadlinePushDedupeKey,
  deadlineReminderDaysForTask,
  isDeadlineWindowOpen,
  isPushChannelEnabled,
  isPushSummaryEnabled,
  isPushTaskActive,
  isSummarySlotDue,
  localClock,
  nextAttemptStatus,
  normalizePushSlots,
  summaryPushDedupeKey
} from "../lib/push-schedule.ts";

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

function task(overrides = {}) {
  return {
    id: "task-1",
    title: "Ship report",
    deadline_date: "2026-12-27",
    status: "todo",
    archived: false,
    trashed_at: null,
    ...overrides
  };
}

const prefs = { enabled: true, push_enabled: true, days_before: [0, 1, 3, 7] };

test("local clock converts UTC into the user's timezone", () => {
  const kolkata = localClock("Asia/Kolkata", new Date("2026-12-20T18:30:00.000Z"));
  assert.deepEqual(kolkata, { date: "2026-12-21", minutes: 0 });

  const newYork = localClock("America/New_York", new Date("2026-12-20T12:00:00.000Z"));
  assert.deepEqual(newYork, { date: "2026-12-20", minutes: 7 * 60 });
});

test("local clock defaults to Asia/Kolkata and survives an invalid timezone", () => {
  const fallback = localClock("Not/AZone", new Date("2026-12-20T18:30:00.000Z"));
  assert.deepEqual(fallback, { date: "2026-12-21", minutes: 0 });

  const missing = localClock(undefined, new Date("2026-12-20T18:30:00.000Z"));
  assert.deepEqual(missing, { date: "2026-12-21", minutes: 0 });
});

test("deadline reminders fire exactly on 7, 3, 1 and 0 days", () => {
  assert.equal(deadlineReminderDaysForTask(task({ deadline_date: "2026-12-27" }), "2026-12-20", prefs), 7);
  assert.equal(deadlineReminderDaysForTask(task({ deadline_date: "2026-12-23" }), "2026-12-20", prefs), 3);
  assert.equal(deadlineReminderDaysForTask(task({ deadline_date: "2026-12-21" }), "2026-12-20", prefs), 1);
  assert.equal(deadlineReminderDaysForTask(task({ deadline_date: "2026-12-20" }), "2026-12-20", prefs), 0);
  assert.equal(deadlineReminderDaysForTask(task({ deadline_date: "2026-12-19" }), "2026-12-20", prefs), null);
  assert.equal(deadlineReminderDaysForTask(task({ deadline_date: "2026-12-25" }), "2026-12-20", prefs), null);
});

test("deadline reminders respect enabled, push_enabled and days_before", () => {
  const deadline = "2026-12-27";
  assert.equal(deadlineReminderDaysForTask(task(), "2026-12-20", { ...prefs, enabled: false }), null);
  assert.equal(deadlineReminderDaysForTask(task(), "2026-12-20", { ...prefs, push_enabled: false }), null);
  assert.equal(deadlineReminderDaysForTask(task(), "2026-12-20", { ...prefs, days_before: [3, 1, 0] }), null);
  assert.equal(
    deadlineReminderDaysForTask(task({ deadline_date: deadline }), "2026-12-20", { ...prefs, days_before: null }),
    7
  );
});

test("deadline reminders ignore completed, cancelled, archived and trashed tasks", () => {
  assert.equal(deadlineReminderDaysForTask(task({ status: "completed" }), "2026-12-20", prefs), null);
  assert.equal(deadlineReminderDaysForTask(task({ status: "cancelled" }), "2026-12-20", prefs), null);
  assert.equal(deadlineReminderDaysForTask(task({ archived: true }), "2026-12-20", prefs), null);
  assert.equal(deadlineReminderDaysForTask(task({ trashed_at: "2026-12-19T10:00:00.000Z" }), "2026-12-20", prefs), null);
  assert.equal(isPushTaskActive(task({ archived: null })), true);
});

test("summary preferences are independent from deadline reminders", () => {
  assert.equal(isPushChannelEnabled({ enabled: true, push_enabled: true }), true);
  assert.equal(isPushChannelEnabled({ enabled: false, push_enabled: true }), false);
  assert.equal(isPushChannelEnabled({ enabled: true, push_enabled: false }), false);
  assert.equal(isPushSummaryEnabled({ enabled: true, push_enabled: true, daily_summary: true }), true);
  assert.equal(isPushSummaryEnabled({ enabled: true, push_enabled: true, daily_summary: false }), false);
  assert.equal(isPushSummaryEnabled({ enabled: false, push_enabled: true, daily_summary: true }), false);
});

test("summary slots use a 45-minute forward window for jitter and retries", () => {
  assert.equal(isSummarySlotDue(5 * 60 + 59, "06:00"), false);
  assert.equal(isSummarySlotDue(6 * 60, "06:00"), true);
  assert.equal(isSummarySlotDue(6 * 60 + 44, "06:00"), true);
  assert.equal(isSummarySlotDue(6 * 60 + 45, "06:00"), false);
  assert.equal(isSummarySlotDue(12 * 60, "12:00"), true);
  assert.equal(isSummarySlotDue(11 * 60 + 59, "12:00"), false);
});

test("deadline reminder window starts at 09:00 local", () => {
  assert.equal(isDeadlineWindowOpen(8 * 60 + 59), false);
  assert.equal(isDeadlineWindowOpen(9 * 60), true);
  assert.equal(isDeadlineWindowOpen(23 * 60 + 59), true);
});

test("push slots default and invalid values are normalized", () => {
  assert.deepEqual(normalizePushSlots(null), ["06:00", "12:00", "18:00"]);
  assert.deepEqual(normalizePushSlots([]), ["06:00", "12:00", "18:00"]);
  assert.deepEqual(normalizePushSlots(["18:00", "bad", "06:00", "06:00", "25:00"]), ["06:00", "18:00"]);
});

test("dedupe keys are stable and distinct", () => {
  assert.equal(summaryPushDedupeKey("2026-12-20", "06:00"), "push:2026-12-20:06:00");
  assert.equal(deadlinePushDedupeKey("task-1", "2026-12-27", 7), "push:deadline:task-1:2026-12-27:7");
  assert.notEqual(
    deadlinePushDedupeKey("task-1", "2026-12-27", 7),
    deadlinePushDedupeKey("task-1", "2026-12-27", 3)
  );
});

test("claim decisions handle duplicates, leases, retries and exhaustion", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  assert.equal(claimDecision(null, now), "send");
  assert.equal(claimDecision({ status: "sent", attempts: 1, updated_at: null }, now), "duplicate");
  assert.equal(claimDecision({ status: "skipped", attempts: 1, updated_at: null }, now), "duplicate");
  assert.equal(
    claimDecision({ status: "pending", attempts: 0, updated_at: new Date(now - 60_000).toISOString() }, now),
    "in_flight"
  );
  assert.equal(
    claimDecision({ status: "pending", attempts: 0, updated_at: new Date(now - 180_000).toISOString() }, now),
    "send"
  );
  assert.equal(claimDecision({ status: "failed", attempts: 2, updated_at: null }, now), "send");
  assert.equal(claimDecision({ status: "failed", attempts: 3, updated_at: null }, now), "exhausted");
  assert.equal(claimDecision({ status: "pending", attempts: 3, updated_at: null }, now), "exhausted");
});

test("attempt status stays pending until the retry limit", () => {
  assert.equal(nextAttemptStatus(1), "pending");
  assert.equal(nextAttemptStatus(2), "pending");
  assert.equal(nextAttemptStatus(3), "failed");
});

console.log(`\n${pass}/${total} push schedule tests passed`);
if (pass !== total) process.exit(1);
