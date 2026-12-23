import assert from "node:assert/strict";
import {
  ACTIVITY_NOTIFICATION_ICON,
  ACTIVITY_PREF_FIELDS,
  aiTasksPreparedDedupeKey,
  buildActivityMessage,
  dispatchActivityPush,
  isActivityEventEnabled,
  isActivityMasterEnabled,
  noteCreatedDedupeKey,
  taskCompletedDedupeKey,
  taskCreatedDedupeKey
} from "../lib/activity-notifications.ts";

const EVENTS = ["task_created", "note_created", "task_completed", "ai_tasks_prepared"];

function sampleMessage(event) {
  if (event === "task_created") {
    return buildActivityMessage({ event, taskId: "task-1", title: "Ship report", deadlineDate: "2026-12-27" });
  }
  if (event === "note_created") {
    return buildActivityMessage({ event, noteId: "note-1", source: "note", title: "Meeting notes" });
  }
  if (event === "task_completed") {
    return buildActivityMessage({ event, taskId: "task-2", title: "Pay invoice" });
  }
  return buildActivityMessage({ event, itemId: "capture-1", title: "Client call", taskCount: 2 });
}

function sampleDedupeKey(event, suffix = "1") {
  if (event === "task_created") return taskCreatedDedupeKey(`task-${suffix}`);
  if (event === "note_created") return noteCreatedDedupeKey("note", `note-${suffix}`);
  if (event === "task_completed") return taskCompletedDedupeKey(`task-${suffix}`, "2026-12-20T10:00:00.000Z");
  return aiTasksPreparedDedupeKey(`capture-${suffix}`);
}

function createFakeRepository({ prefsByUser = {}, subsByUser = {} } = {}) {
  const logs = new Map();
  const deleted = [];
  const calls = { preferences: [], subscriptions: [], claims: 0 };
  return {
    logs,
    deleted,
    calls,
    repository: {
      async getPreferences(userId) {
        calls.preferences.push(userId);
        return prefsByUser[userId] ?? null;
      },
      async getSubscriptions(userId) {
        calls.subscriptions.push(userId);
        return (subsByUser[userId] || []).map((sub) => ({ ...sub }));
      },
      async claimEvent(input) {
        calls.claims++;
        const key = `${input.userId}\u0000${input.dedupeKey}`;
        if (logs.has(key)) return { status: "duplicate" };
        const claimId = `log-${logs.size + 1}`;
        logs.set(key, {
          claimId,
          userId: input.userId,
          event: input.event,
          dedupeKey: input.dedupeKey,
          taskId: input.taskId,
          status: "pending",
          attempts: 0
        });
        return { status: "claimed", claimId };
      },
      async updateLog(claimId, patch) {
        for (const log of logs.values()) {
          if (log.claimId === claimId) Object.assign(log, patch);
        }
      },
      async deleteSubscriptions(ids) {
        deleted.push(...ids);
        return ids.length;
      }
    }
  };
}

function createFakeTransport({ configured = true, failIds = [], deadIds = [] } = {}) {
  const sent = [];
  const failures = new Set(failIds);
  const dead = new Set(deadIds);
  return {
    sent,
    transport: {
      isConfigured: () => configured,
      async send(subscription, payload) {
        if (dead.has(subscription.id)) {
          const error = new Error("subscription gone");
          error.statusCode = 410;
          throw error;
        }
        if (failures.has(subscription.id)) {
          const error = new Error("push service unavailable");
          error.statusCode = 503;
          throw error;
        }
        sent.push({ subscription, payload: JSON.parse(payload) });
      }
    }
  };
}

function sub(id, userId) {
  return { id, user_id: userId, endpoint: `https://push.example/${id}`, p256dh: "key", auth: "secret" };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("builds branded messages for all four activity events", () => {
  const messages = EVENTS.map(sampleMessage);
  for (const message of messages) {
    assert.match(message.title, /^Second Brain AI — /);
    assert.equal(message.icon, ACTIVITY_NOTIFICATION_ICON);
    assert.ok(message.body.length > 0);
    assert.ok(message.tag.startsWith("sb-activity-"));
  }
  assert.equal(messages[0].url, "/all");
  assert.equal(messages[1].url, "/notes?open=note-1");
  assert.equal(messages[2].url, "/all");
  assert.equal(messages[3].url, "/inbox?item=capture-1");
  assert.match(messages[3].body, /^2 tasks prepared/);
});

test("supports task-note activity messages separately from smart notes", () => {
  const message = buildActivityMessage({
    event: "note_created",
    noteId: "task-note-1",
    source: "task_note",
    title: "Remember the invoice number",
    taskTitle: "Pay invoice"
  });
  assert.equal(message.title, "Second Brain AI — Note saved");
  assert.equal(message.body, 'A note was added to "Pay invoice".');
  assert.equal(message.url, "/all");
  assert.equal(message.tag, "sb-activity-task-note-task-note-1");
});

test("activity dedupe keys are stable and distinct", () => {
  assert.equal(taskCreatedDedupeKey("task-1"), "activity:task_created:task-1");
  assert.equal(noteCreatedDedupeKey("note", "note-1"), "activity:note_created:note:note-1");
  assert.equal(noteCreatedDedupeKey("task_note", "note-1"), "activity:note_created:task_note:note-1");
  assert.equal(
    taskCompletedDedupeKey("task-1", "2026-12-20T10:00:00.000Z"),
    "activity:task_completed:task-1:2026-12-20T10:00:00.000Z"
  );
  assert.equal(aiTasksPreparedDedupeKey("capture-1"), "activity:ai_tasks_prepared:capture-1");
  assert.notEqual(noteCreatedDedupeKey("note", "x"), noteCreatedDedupeKey("task_note", "x"));
});

test("master activity toggle disables all four events", async () => {
  for (const event of EVENTS) {
    const prefs = { activity_notifications_enabled: false };
    const fake = createFakeRepository({
      prefsByUser: { user1: prefs },
      subsByUser: { user1: [sub("device-1", "user1")] }
    });
    const fakeTransport = createFakeTransport();
    const result = await dispatchActivityPush({
      userId: "user1",
      event,
      dedupeKey: sampleDedupeKey(event),
      payload: sampleMessage(event),
      repository: fake.repository,
      transport: fakeTransport.transport
    });
    assert.equal(result.skipped, "disabled");
    assert.equal(result.sent, 0);
    assert.equal(fakeTransport.sent.length, 0);
    assert.equal(fake.logs.size, 0);
    assert.equal(isActivityEventEnabled(prefs, event), false);
  }
});

test("each individual activity toggle disables only its own event", async () => {
  for (const event of EVENTS) {
    const field = ACTIVITY_PREF_FIELDS[event];
    const prefs = { activity_notifications_enabled: true, push_enabled: true, [field]: false };
    for (const other of EVENTS) {
      assert.equal(isActivityEventEnabled(prefs, other), other !== event);
    }
    const fake = createFakeRepository({
      prefsByUser: { user1: prefs },
      subsByUser: { user1: [sub("device-1", "user1")] }
    });
    const fakeTransport = createFakeTransport();
    const blocked = await dispatchActivityPush({
      userId: "user1",
      event,
      dedupeKey: sampleDedupeKey(event),
      payload: sampleMessage(event),
      repository: fake.repository,
      transport: fakeTransport.transport
    });
    assert.equal(blocked.skipped, "disabled");
    assert.equal(fakeTransport.sent.length, 0);
  }
});

test("activity prefs default on when missing and respect push_enabled", () => {
  assert.equal(isActivityMasterEnabled(null), true);
  assert.equal(isActivityEventEnabled(undefined, "task_created"), true);
  assert.equal(isActivityEventEnabled({ activity_task_created: null }, "task_created"), true);
  assert.equal(isActivityEventEnabled({ push_enabled: false }, "task_created"), false);
});

test("sends only to the acting user's subscriptions", async () => {
  const fake = createFakeRepository({
    prefsByUser: { user1: {}, user2: {} },
    subsByUser: {
      user1: [sub("u1-device-a", "user1"), sub("u1-device-b", "user1")],
      user2: [sub("u2-device-a", "user2")]
    }
  });
  const fakeTransport = createFakeTransport();
  const result = await dispatchActivityPush({
    userId: "user1",
    event: "task_created",
    dedupeKey: taskCreatedDedupeKey("task-1"),
    payload: sampleMessage("task_created"),
    repository: fake.repository,
    transport: fakeTransport.transport
  });
  assert.equal(result.sent, 2);
  assert.deepEqual(fakeTransport.sent.map((row) => row.subscription.id).sort(), ["u1-device-a", "u1-device-b"]);
  assert.deepEqual(fake.calls.subscriptions, ["user1"]);
  assert.equal(fake.logs.size, 1);
  assert.equal([...fake.logs.values()][0].userId, "user1");
});

test("never sends the same activity event twice", async () => {
  const fake = createFakeRepository({
    prefsByUser: { user1: {} },
    subsByUser: { user1: [sub("device-1", "user1")] }
  });
  const fakeTransport = createFakeTransport();
  const input = {
    userId: "user1",
    event: "task_completed",
    dedupeKey: sampleDedupeKey("task_completed"),
    payload: sampleMessage("task_completed"),
    repository: fake.repository,
    transport: fakeTransport.transport
  };
  const first = await dispatchActivityPush(input);
  const second = await dispatchActivityPush(input);
  assert.equal(first.sent, 1);
  assert.equal(second.skipped, "duplicate");
  assert.equal(second.sent, 0);
  assert.equal(fakeTransport.sent.length, 1);
  assert.equal(fake.logs.size, 1);
  assert.equal([...fake.logs.values()][0].status, "sent");
});

test("delivers all four activity events with background-ready payloads", async () => {
  const fake = createFakeRepository({
    prefsByUser: { user1: {} },
    subsByUser: { user1: [sub("device-1", "user1")] }
  });
  const fakeTransport = createFakeTransport();
  for (const event of EVENTS) {
    const result = await dispatchActivityPush({
      userId: "user1",
      event,
      dedupeKey: sampleDedupeKey(event, event),
      payload: sampleMessage(event),
      repository: fake.repository,
      transport: fakeTransport.transport
    });
    assert.equal(result.sent, 1);
  }
  assert.equal(fakeTransport.sent.length, 4);
  for (const row of fakeTransport.sent) {
    assert.match(row.payload.title, /^Second Brain AI — /);
    assert.equal(row.payload.icon, ACTIVITY_NOTIFICATION_ICON);
    assert.ok(row.payload.body);
    assert.ok(row.payload.url.startsWith("/"));
    assert.ok(row.payload.tag.startsWith("sb-activity-"));
  }
});

test("skips safely without subscriptions, transport, or a claim", async () => {
  const noSubs = createFakeRepository({ prefsByUser: { user1: {} }, subsByUser: { user1: [] } });
  const transportA = createFakeTransport();
  const resultA = await dispatchActivityPush({
    userId: "user1",
    event: "task_created",
    dedupeKey: sampleDedupeKey("task_created"),
    payload: sampleMessage("task_created"),
    repository: noSubs.repository,
    transport: transportA.transport
  });
  assert.equal(resultA.skipped, "no_subscriptions");
  assert.equal(noSubs.logs.size, 0);

  const unconfigured = createFakeRepository({
    prefsByUser: { user1: {} },
    subsByUser: { user1: [sub("device-1", "user1")] }
  });
  const resultB = await dispatchActivityPush({
    userId: "user1",
    event: "task_created",
    dedupeKey: sampleDedupeKey("task_created"),
    payload: sampleMessage("task_created"),
    repository: unconfigured.repository,
    transport: createFakeTransport({ configured: false }).transport
  });
  assert.equal(resultB.skipped, "not_configured");
  assert.equal(unconfigured.logs.size, 0);
});

test("handles delivery failures safely and removes expired subscriptions", async () => {
  const fake = createFakeRepository({
    prefsByUser: { user1: {} },
    subsByUser: {
      user1: [sub("good", "user1"), sub("dead", "user1"), sub("flaky", "user1")]
    }
  });
  const fakeTransport = createFakeTransport({ failIds: ["flaky"], deadIds: ["dead"] });
  const result = await dispatchActivityPush({
    userId: "user1",
    event: "ai_tasks_prepared",
    dedupeKey: sampleDedupeKey("ai_tasks_prepared"),
    payload: sampleMessage("ai_tasks_prepared"),
    repository: fake.repository,
    transport: fakeTransport.transport
  });
  assert.equal(result.ok, true);
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 2);
  assert.equal(result.removed, 1);
  assert.deepEqual(fake.deleted, ["dead"]);
  const log = [...fake.logs.values()][0];
  assert.equal(log.status, "sent");
  assert.equal(log.attempts, 1);

  const allFail = createFakeRepository({
    prefsByUser: { user1: {} },
    subsByUser: { user1: [sub("flaky", "user1")] }
  });
  const failedResult = await dispatchActivityPush({
    userId: "user1",
    event: "note_created",
    dedupeKey: sampleDedupeKey("note_created"),
    payload: sampleMessage("note_created"),
    repository: allFail.repository,
    transport: createFakeTransport({ failIds: ["flaky"] }).transport
  });
  assert.equal(failedResult.ok, false);
  assert.equal(failedResult.sent, 0);
  assert.equal(failedResult.failed, 1);
  assert.equal([...allFail.logs.values()][0].status, "failed");
});

let passed = 0;
for (const entry of tests) {
  try {
    await entry.fn();
    passed++;
    console.log(`PASS  ${entry.name}`);
  } catch (error) {
    console.log(`FAIL  ${entry.name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`\n${passed}/${tests.length} activity notification tests passed`);
if (passed !== tests.length) process.exit(1);
