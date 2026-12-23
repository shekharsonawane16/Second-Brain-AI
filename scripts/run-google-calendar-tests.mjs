import assert from "node:assert/strict";
import { disconnectGoogleCalendarForUser } from "../lib/google-calendar-disconnect.ts";
import {
  buildGoogleEventBody,
  deterministicGoogleEventId,
  isOwnedByTask,
  isTaskEligibleForCalendar,
  syncTaskCalendarEvent,
  taskNeedsCalendarSync
} from "../lib/google-calendar-sync.ts";

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL  ${name}`);
    console.error(error);
  }
}

function makeTask(overrides = {}) {
  return {
    id: "task_1",
    title: "Submit quarterly report",
    description: "Include revenue and pipeline notes.",
    deadline_date: "2026-12-24",
    deadline_time: "09:30",
    status: "todo",
    archived: false,
    trashed_at: null,
    google_event_id: null,
    google_event_synced_at: null,
    ...overrides
  };
}

function makeOwnedEvent(id, taskId, userId, overrides = {}) {
  return {
    id,
    htmlLink: `https://calendar.google.com/event?eid=${id}`,
    summary: "Existing title",
    extendedProperties: {
      private: {
        app: "second-brain-ai",
        secondBrainTaskId: taskId,
        ...(userId ? { secondBrainUserId: userId } : {})
      }
    },
    ...overrides
  };
}

function createFakeCalendar({ events = [], task = null, hiddenFromSearch = [], deletedIds = [] } = {}) {
  const store = new Map(events.map((event) => [event.id, event]));
  const hidden = new Set(hiddenFromSearch);
  const tombstones = new Set(deletedIds);
  const calls = { get: [], find: [], insert: [], update: [], delete: [], save: 0, clear: 0 };
  let saveFailures = 0;
  let sequence = 0;

  const adapters = {
    async getEvent(eventId) {
      calls.get.push(eventId);
      if (tombstones.has(eventId)) return null;
      return store.get(eventId) || null;
    },
    async findEventsByTaskId(taskId) {
      calls.find.push(taskId);
      return [...store.values()].filter((event) => (
        !hidden.has(event.id) &&
        event.extendedProperties?.private?.app === "second-brain-ai" &&
        event.extendedProperties?.private?.secondBrainTaskId === taskId
      ));
    },
    async insertEvent(body) {
      calls.insert.push(body);
      if (body.id && (store.has(body.id) || tombstones.has(body.id))) {
        const error = new Error("Event id already exists.");
        error.status = 409;
        throw error;
      }
      const id = body.id || `evt_${++sequence}`;
      const event = {
        id,
        htmlLink: `https://calendar.google.com/event?eid=${id}`,
        summary: body.summary,
        description: body.description,
        start: body.start,
        end: body.end,
        extendedProperties: body.extendedProperties
      };
      store.set(id, event);
      return event;
    },
    async updateEvent(eventId, body) {
      calls.update.push({ eventId, body });
      if (!store.has(eventId)) {
        const error = new Error("Not found.");
        error.status = 404;
        throw error;
      }
      const current = store.get(eventId);
      const next = {
        ...current,
        id: eventId,
        htmlLink: current.htmlLink || `https://calendar.google.com/event?eid=${eventId}`,
        summary: body.summary,
        description: body.description,
        start: body.start,
        end: body.end,
        extendedProperties: body.extendedProperties
      };
      store.set(eventId, next);
      return next;
    },
    async deleteEvent(eventId) {
      calls.delete.push(eventId);
      if (!store.has(eventId)) {
        const error = new Error("Not found.");
        error.status = 404;
        throw error;
      }
      store.delete(eventId);
    },
    async saveEventId(eventId) {
      calls.save++;
      if (saveFailures > 0) {
        saveFailures--;
        throw new Error("Database write failed.");
      }
      if (task) task.google_event_id = eventId;
    },
    async clearEventId() {
      calls.clear++;
      if (task) task.google_event_id = null;
    }
  };

  return {
    store,
    calls,
    adapters,
    failNextSave() { saveFailures++; }
  };
}

console.log("\nGoogle Calendar integration tests\n");

await test("disconnect removes connection, revokes tokens, clears pending states and keeps events untouched", async () => {
  const log = [];
  const result = await disconnectGoogleCalendarForUser({
    async loadConnection() {
      return { data: { refresh_token: "refresh-1", access_token: "access-1" }, error: null };
    },
    async deleteConnection() {
      log.push("delete");
      return { error: null, deletedCount: 1 };
    },
    async revokeToken(token) {
      log.push(`revoke:${token}`);
      return true;
    },
    async clearOAuthStates() {
      log.push("clear-states");
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.disconnected, true);
  assert.equal(result.revoked, true);
  assert.deepEqual(log, ["delete", "revoke:refresh-1", "revoke:access-1", "clear-states"]);
});

await test("disconnect reports failure when the connection row was not actually deleted", async () => {
  let revoked = false;
  const result = await disconnectGoogleCalendarForUser({
    async loadConnection() {
      return { data: { refresh_token: "refresh-1", access_token: "access-1" }, error: null };
    },
    async deleteConnection() {
      return { error: null, deletedCount: 0 };
    },
    async revokeToken() {
      revoked = true;
      return true;
    },
    async clearOAuthStates() {}
  });
  assert.equal(result.ok, false);
  assert.equal(result.disconnected, false);
  assert.equal(revoked, false);
  assert.match(result.error || "", /not removed/i);
});

await test("disconnect is idempotent when already disconnected", async () => {
  let cleared = false;
  const result = await disconnectGoogleCalendarForUser({
    async loadConnection() { return { data: null, error: null }; },
    async deleteConnection() { throw new Error("should not delete"); },
    async revokeToken() { throw new Error("should not revoke"); },
    async clearOAuthStates() { cleared = true; }
  });
  assert.equal(result.ok, true);
  assert.equal(result.disconnected, true);
  assert.equal(result.revoked, false);
  assert.equal(cleared, true);
});

await test("disconnect reports a warning if Google revocation fails but local connection is removed", async () => {
  const result = await disconnectGoogleCalendarForUser({
    async loadConnection() {
      return { data: { refresh_token: "refresh-1", access_token: null }, error: null };
    },
    async deleteConnection() { return { error: null, deletedCount: 1 }; },
    async revokeToken() { return false; },
    async clearOAuthStates() {}
  });
  assert.equal(result.ok, true);
  assert.equal(result.disconnected, true);
  assert.equal(result.revoked, false);
  assert.match(result.warning || "", /did not confirm token revocation/i);
});

await test("disconnect does not claim success if deletion errors", async () => {
  const result = await disconnectGoogleCalendarForUser({
    async loadConnection() { return { data: { refresh_token: "r" }, error: null }; },
    async deleteConnection() { return { error: { message: "permission denied" }, deletedCount: 0 }; },
    async revokeToken() { return true; },
    async clearOAuthStates() {}
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "permission denied");
});

await test("event body includes title, description, deadline date/time, timezone and ownership metadata", () => {
  const body = buildGoogleEventBody(makeTask(), "Asia/Kolkata", "user-1");
  assert.equal(body.summary, "Submit quarterly report");
  assert.match(String(body.description), /Include revenue and pipeline notes\./);
  assert.match(String(body.description), /Status: todo/);
  assert.equal(body.start.dateTime, "2026-12-24T09:30:00");
  assert.equal(body.start.timeZone, "Asia/Kolkata");
  assert.equal(body.end.dateTime, "2026-12-24T10:30:00");
  assert.equal(body.end.timeZone, "Asia/Kolkata");
  assert.equal(body.extendedProperties.private.app, "second-brain-ai");
  assert.equal(body.extendedProperties.private.secondBrainTaskId, "task_1");
  assert.equal(body.extendedProperties.private.secondBrainUserId, "user-1");
});

await test("timed task near midnight rolls the end time to the next day", () => {
  const body = buildGoogleEventBody(makeTask({ deadline_time: "23:30" }), "Asia/Dubai", "user-1");
  assert.equal(body.end.dateTime, "2026-12-25T00:30:00");
});

await test("all-day event body uses an exclusive next-day end date", () => {
  const body = buildGoogleEventBody(makeTask({ deadline_time: null }), "Asia/Kolkata", "user-1");
  assert.equal(body.start.date, "2026-12-24");
  assert.equal(body.end.date, "2026-12-25");
  assert.equal(body.start.dateTime, undefined);
  assert.equal(body.description.includes("Synced from Second Brain AI"), true);
});

await test("task eligibility rejects missing/invalid deadline, archived, trashed and cancelled tasks", () => {
  assert.equal(isTaskEligibleForCalendar(makeTask()), true);
  assert.equal(isTaskEligibleForCalendar(makeTask({ deadline_date: null })), false);
  assert.equal(isTaskEligibleForCalendar(makeTask({ deadline_date: "24-12-2026" })), false);
  assert.equal(isTaskEligibleForCalendar(makeTask({ archived: true })), false);
  assert.equal(isTaskEligibleForCalendar(makeTask({ trashed_at: "2026-12-20T00:00:00Z" })), false);
  assert.equal(isTaskEligibleForCalendar(makeTask({ status: "cancelled" })), false);
  assert.equal(isTaskEligibleForCalendar(makeTask({ status: "completed" })), true);
});

await test("ownership check only accepts events created by this app for this task and user", () => {
  const event = makeOwnedEvent("evt-1", "task_1", "user-1");
  assert.equal(isOwnedByTask(event, "task_1", "user-1"), true);
  assert.equal(isOwnedByTask(event, "task_2", "user-1"), false);
  assert.equal(isOwnedByTask(event, "task_1", "user-2"), false);
  assert.equal(isOwnedByTask({ id: "personal" }, "task_1", "user-1"), false);
  assert.equal(isOwnedByTask(makeOwnedEvent("legacy", "task_1", null), "task_1", "user-1"), true);
});

await test("deterministic event id is stable per user/task/revision and uses valid base32hex characters", () => {
  const first = deterministicGoogleEventId("user-1", "task_1");
  assert.equal(first, deterministicGoogleEventId("user-1", "task_1"));
  assert.notEqual(first, deterministicGoogleEventId("user-2", "task_1"));
  assert.notEqual(first, deterministicGoogleEventId("user-1", "task_2"));
  assert.notEqual(first, deterministicGoogleEventId("user-1", "task_1", "2026-12-20T10:00:00.000Z"));
  assert.match(first, /^[0-9a-v]{5,1024}$/);
});

await test("new eligible task creates one event, stores its id and sends branded data", async () => {
  const task = makeTask();
  const fake = createFakeCalendar({ task });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.synced, true);
  assert.equal(result.action, "created");
  assert.equal(fake.calls.insert.length, 1);
  assert.equal(fake.calls.update.length, 0);
  assert.equal(result.event_id, deterministicGoogleEventId("user-1", task.id));
  assert.equal(task.google_event_id, result.event_id);
  const event = fake.store.get(result.event_id);
  assert.equal(event.summary, "Submit quarterly report");
  assert.equal(event.start.timeZone, "Asia/Kolkata");
});

await test("new task without deadline creates no calendar event", async () => {
  const task = makeTask({ deadline_date: null });
  const fake = createFakeCalendar({ task });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.synced, false);
  assert.equal(result.action, "skipped");
  assert.equal(fake.calls.insert.length, 0);
  assert.equal(fake.calls.update.length, 0);
  assert.equal(fake.calls.delete.length, 0);
});

await test("editing a task deadline updates the same event without duplication", async () => {
  const task = makeTask();
  const fake = createFakeCalendar({ task });
  const first = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  const firstId = first.event_id;
  task.deadline_date = "2026-12-28";
  task.deadline_time = "14:00";
  task.title = "Submit final report";
  const second = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(second.action, "updated");
  assert.equal(second.event_id, firstId);
  assert.equal(fake.calls.insert.length, 1);
  assert.equal(fake.calls.update.length, 1);
  assert.equal(fake.store.size, 1);
  const event = fake.store.get(firstId);
  assert.equal(event.summary, "Submit final report");
  assert.equal(event.start.dateTime, "2026-12-28T14:00:00");
});

await test("unrelated personal event passed as candidate id is never modified", async () => {
  const personal = { id: "personal-1", summary: "Dentist", start: { dateTime: "2026-12-22T10:00:00" } };
  const task = makeTask({ google_event_id: "personal-1" });
  const fake = createFakeCalendar({ task, events: [personal] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "created");
  assert.equal(fake.store.get("personal-1").summary, "Dentist");
  assert.equal(fake.store.size, 2);
});

await test("lost local event id is recovered from task metadata instead of inserting a duplicate", async () => {
  const task = makeTask();
  const existing = makeOwnedEvent("existing-77", task.id, "user-1");
  const fake = createFakeCalendar({ task, events: [existing] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "updated");
  assert.equal(result.event_id, "existing-77");
  assert.equal(fake.calls.insert.length, 0);
  assert.equal(fake.calls.update.length, 1);
  assert.equal(fake.store.size, 1);
});

await test("task without deadline deletes only its previously owned event", async () => {
  const personal = { id: "personal-1", summary: "Personal" };
  const owned = makeOwnedEvent("owned-1", "task_1", "user-1");
  const task = makeTask({ deadline_date: null, google_event_id: "owned-1" });
  const fake = createFakeCalendar({ task, events: [personal, owned] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "deleted");
  assert.equal(fake.calls.delete.includes("personal-1"), false);
  assert.equal(fake.store.has("personal-1"), true);
  assert.equal(fake.store.has("owned-1"), false);
});

await test("delete action removes owned event and ignores personal events", async () => {
  const personal = { id: "personal-1", summary: "Personal" };
  const owned = makeOwnedEvent("owned-1", "task_1", "user-1");
  const fake = createFakeCalendar({ events: [personal, owned] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: "task_1",
    action: "delete",
    timezone: "Asia/Kolkata",
    task: null,
    clientEventId: "personal-1",
    adapters: fake.adapters
  });
  assert.equal(result.action, "deleted");
  assert.equal(result.event_id, "owned-1");
  assert.equal(fake.store.has("personal-1"), true);
  assert.equal(fake.store.has("owned-1"), false);
});

await test("delete action cannot delete another user's event with the same task id", async () => {
  const otherUserEvent = makeOwnedEvent("other-1", "task_1", "user-2");
  const fake = createFakeCalendar({ events: [otherUserEvent] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: "task_1",
    action: "delete",
    timezone: "Asia/Kolkata",
    task: null,
    adapters: fake.adapters
  });
  assert.equal(result.action, "not_found");
  assert.equal(fake.calls.delete.length, 0);
  assert.equal(fake.store.has("other-1"), true);
});

await test("user isolation ignores another user's matching event and creates an owned one", async () => {
  const task = makeTask();
  const other = makeOwnedEvent("other-1", task.id, "user-2");
  const fake = createFakeCalendar({ task, events: [other] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "created");
  assert.notEqual(result.event_id, "other-1");
  assert.equal(fake.store.get("other-1").summary, "Existing title");
  assert.equal(fake.store.size, 2);
});

await test("concurrent duplicate insert conflict updates the deterministic event instead of duplicating", async () => {
  const task = makeTask();
  const deterministic = deterministicGoogleEventId("user-1", task.id);
  const raced = makeOwnedEvent(deterministic, task.id, "user-1");
  const fake = createFakeCalendar({ task, events: [raced], hiddenFromSearch: [deterministic] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "updated");
  assert.equal(result.event_id, deterministic);
  assert.equal(fake.store.size, 1);
  assert.equal(fake.calls.insert.length, 1);
  assert.equal(fake.calls.update.length, 1);
});

await test("reserved id left by a deleted Google event falls back to a new id without failing the task", async () => {
  const task = makeTask({ updated_at: "2026-12-20T10:00:00.000Z" });
  const reserved = deterministicGoogleEventId("user-1", task.id, task.updated_at);
  const fake = createFakeCalendar({ task, deletedIds: [reserved] });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "created");
  assert.notEqual(result.event_id, reserved);
  assert.equal(fake.calls.insert.length, 2);
  assert.equal(fake.store.size, 1);
  assert.equal(task.google_event_id, result.event_id);
});

await test("failed event-id save preserves the task event and retry updates it without duplicate", async () => {
  const task = makeTask();
  const fake = createFakeCalendar({ task });
  fake.failNextSave();
  await assert.rejects(() => syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  }), /Database write failed/);
  assert.equal(fake.store.size, 1);
  assert.equal(task.google_event_id, null);

  const retry = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(retry.action, "updated");
  assert.equal(fake.calls.insert.length, 1);
  assert.equal(fake.calls.update.length, 1);
  assert.equal(fake.store.size, 1);
  assert.equal(task.google_event_id, retry.event_id);
});

await test("missing stored event is recreated once when upsert retries after a 404", async () => {
  const task = makeTask({ google_event_id: "deleted-event" });
  const fake = createFakeCalendar({ task });
  const result = await syncTaskCalendarEvent({
    userId: "user-1",
    taskId: task.id,
    action: "upsert",
    timezone: "Asia/Kolkata",
    task,
    adapters: fake.adapters
  });
  assert.equal(result.action, "created");
  assert.equal(fake.calls.update.length, 0);
  assert.equal(fake.calls.insert.length, 1);
  assert.equal(fake.store.size, 1);
});

await test("manual sync selection includes new and stale tasks and excludes fresh or ineligible ones", () => {
  assert.equal(taskNeedsCalendarSync(makeTask()), true);
  assert.equal(taskNeedsCalendarSync(makeTask({
    google_event_id: "evt-1",
    google_event_synced_at: "2026-12-20T10:00:00.000Z",
    updated_at: "2026-12-20T09:00:00.000Z"
  })), false);
  assert.equal(taskNeedsCalendarSync(makeTask({
    google_event_id: "evt-1",
    google_event_synced_at: "2026-12-20T10:00:00.000Z",
    updated_at: "2026-12-20T11:00:00.000Z"
  })), true);
  assert.equal(taskNeedsCalendarSync(makeTask({ google_event_id: "evt-1", google_event_synced_at: null })), true);
  assert.equal(taskNeedsCalendarSync(makeTask({ deadline_date: null, google_event_id: null })), false);
  assert.equal(taskNeedsCalendarSync(makeTask({ archived: true })), false);
});

await test("connection removal and reconnection can be followed by a fresh create using new user/task state", async () => {
  const task = makeTask();
  const fake = createFakeCalendar({ task });
  let connected = true;
  const syncIfConnected = async () => {
    if (!connected) return { action: "not_connected" };
    return syncTaskCalendarEvent({
      userId: "user-1",
      taskId: task.id,
      action: "upsert",
      timezone: "Asia/Kolkata",
      task,
      adapters: fake.adapters
    });
  };
  connected = false;
  assert.equal((await syncIfConnected()).action, "not_connected");
  assert.equal(fake.calls.insert.length, 0);
  connected = true;
  const result = await syncIfConnected();
  assert.equal(result.action, "created");
  assert.equal(fake.store.size, 1);
});

await test("task without deadline builder rejects instead of creating a malformed event", () => {
  assert.throws(() => buildGoogleEventBody(makeTask({ deadline_date: null }), "Asia/Kolkata", "user-1"), /no deadline/i);
});

console.log(`\nGoogle Calendar tests: ${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.error(`Failed: ${failures.join(", ")}`);
  process.exitCode = 1;
}
