export type ActivityEventType =
  | "task_created"
  | "note_created"
  | "task_completed"
  | "ai_tasks_prepared";

export type UserActivityEventType = Exclude<ActivityEventType, "ai_tasks_prepared">;

export const USER_ACTIVITY_EVENTS: readonly UserActivityEventType[] = [
  "task_created",
  "note_created",
  "task_completed"
];

export interface ActivityPreferences {
  push_enabled?: boolean | null;
  activity_notifications_enabled?: boolean | null;
  activity_task_created?: boolean | null;
  activity_note_created?: boolean | null;
  activity_task_completed?: boolean | null;
  activity_ai_tasks_prepared?: boolean | null;
}

export const ACTIVITY_PREF_FIELDS: Record<ActivityEventType, keyof ActivityPreferences> = {
  task_created: "activity_task_created",
  note_created: "activity_note_created",
  task_completed: "activity_task_completed",
  ai_tasks_prepared: "activity_ai_tasks_prepared"
};

export const ACTIVITY_NOTIFICATION_ICON = "/icons/icon-192.png";

export interface ActivityPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  icon: string;
}

export type ActivityMessageInput =
  | {
      event: "task_created";
      taskId: string;
      title: string;
      deadlineDate?: string | null;
    }
  | {
      event: "note_created";
      noteId: string;
      source: "note" | "task_note";
      title: string;
      taskTitle?: string | null;
    }
  | {
      event: "task_completed";
      taskId: string;
      title: string;
    }
  | {
      event: "ai_tasks_prepared";
      itemId: string;
      title: string;
      taskCount: number;
    };

export function isUserActivityEvent(value: unknown): value is UserActivityEventType {
  return typeof value === "string" && (USER_ACTIVITY_EVENTS as readonly string[]).includes(value);
}

export function isActivityMasterEnabled(prefs: ActivityPreferences | null | undefined): boolean {
  return prefs?.push_enabled !== false && prefs?.activity_notifications_enabled !== false;
}

export function isActivityEventEnabled(
  prefs: ActivityPreferences | null | undefined,
  event: ActivityEventType
): boolean {
  return isActivityMasterEnabled(prefs) && prefs?.[ACTIVITY_PREF_FIELDS[event]] !== false;
}

export function taskCreatedDedupeKey(taskId: string): string {
  return `activity:task_created:${taskId}`;
}

export function noteCreatedDedupeKey(source: "note" | "task_note", noteId: string): string {
  return `activity:note_created:${source}:${noteId}`;
}

export function taskCompletedDedupeKey(taskId: string, completedAt: string): string {
  return `activity:task_completed:${taskId}:${completedAt}`;
}

export function aiTasksPreparedDedupeKey(itemId: string): string {
  return `activity:ai_tasks_prepared:${itemId}`;
}

function cleanText(value: unknown, fallback: string, max = 120): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, max);
}

export function buildActivityMessage(input: ActivityMessageInput): ActivityPushPayload {
  if (input.event === "task_created") {
    const title = cleanText(input.title, "Untitled task");
    const deadline = input.deadlineDate ? cleanText(input.deadlineDate, "", 10) : "";
    return {
      title: "Second Brain AI — Task added",
      body: deadline ? `"${title}" was added · deadline ${deadline}.` : `"${title}" was added to your tasks.`,
      url: "/all",
      tag: `sb-activity-task-created-${input.taskId}`,
      icon: ACTIVITY_NOTIFICATION_ICON
    };
  }

  if (input.event === "note_created") {
    if (input.source === "task_note") {
      const taskTitle = cleanText(input.taskTitle, "your task");
      return {
        title: "Second Brain AI — Note saved",
        body: `A note was added to "${taskTitle}".`,
        url: "/all",
        tag: `sb-activity-task-note-${input.noteId}`,
        icon: ACTIVITY_NOTIFICATION_ICON
      };
    }
    const title = cleanText(input.title, "Untitled note");
    return {
      title: "Second Brain AI — Note saved",
      body: `"${title}" was added to your notes.`,
      url: `/notes?open=${encodeURIComponent(input.noteId)}`,
      tag: `sb-activity-note-created-${input.noteId}`,
      icon: ACTIVITY_NOTIFICATION_ICON
    };
  }

  if (input.event === "task_completed") {
    const title = cleanText(input.title, "Untitled task");
    return {
      title: "Second Brain AI — Task completed",
      body: `Nice work! "${title}" is done.`,
      url: "/all",
      tag: `sb-activity-task-completed-${input.taskId}`,
      icon: ACTIVITY_NOTIFICATION_ICON
    };
  }

  const count = Math.max(1, Math.floor(Number(input.taskCount) || 0));
  const title = cleanText(input.title, "your capture");
  return {
    title: "Second Brain AI — AI tasks ready",
    body: `${count} task${count === 1 ? "" : "s"} prepared from "${title}" for your review.`,
    url: `/inbox?item=${encodeURIComponent(input.itemId)}`,
    tag: `sb-activity-ai-tasks-${input.itemId}`,
    icon: ACTIVITY_NOTIFICATION_ICON
  };
}

export interface ActivitySubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type ActivityClaimResult =
  | { status: "claimed"; claimId: string }
  | { status: "duplicate" }
  | { status: "error" };

export interface ActivityPushRepository {
  getPreferences(userId: string): Promise<ActivityPreferences | null>;
  getSubscriptions(userId: string): Promise<ActivitySubscriptionRow[]>;
  claimEvent(input: {
    userId: string;
    event: ActivityEventType;
    dedupeKey: string;
    taskId: string | null;
    nowIso: string;
  }): Promise<ActivityClaimResult>;
  updateLog(
    claimId: string,
    patch: {
      status: "sent" | "failed";
      attempts: number;
      sentAt: string | null;
      lastError: string | null;
      nowIso: string;
    }
  ): Promise<void>;
  deleteSubscriptions(ids: string[]): Promise<number>;
}

export interface ActivityPushTransport {
  isConfigured(): boolean;
  send(subscription: ActivitySubscriptionRow, payload: string): Promise<void>;
}

export type ActivitySkipReason =
  | "not_configured"
  | "disabled"
  | "no_subscriptions"
  | "duplicate"
  | "claim_failed"
  | "error"
  | null;

export interface ActivityDispatchResult {
  ok: boolean;
  sent: number;
  failed: number;
  removed: number;
  skipped: ActivitySkipReason;
}

export async function dispatchActivityPush(input: {
  userId: string;
  event: ActivityEventType;
  dedupeKey: string;
  payload: ActivityPushPayload;
  taskId?: string | null;
  repository: ActivityPushRepository;
  transport: ActivityPushTransport;
  nowMs?: number;
}): Promise<ActivityDispatchResult> {
  const empty: ActivityDispatchResult = { ok: false, sent: 0, failed: 0, removed: 0, skipped: null };
  if (!input.transport.isConfigured()) return { ...empty, skipped: "not_configured" };

  let prefs: ActivityPreferences | null;
  try {
    prefs = await input.repository.getPreferences(input.userId);
  } catch {
    return { ...empty, skipped: "error" };
  }
  if (!isActivityEventEnabled(prefs, input.event)) return { ...empty, skipped: "disabled" };

  let subscriptions: ActivitySubscriptionRow[];
  try {
    subscriptions = await input.repository.getSubscriptions(input.userId);
  } catch {
    return { ...empty, skipped: "error" };
  }
  if (!subscriptions.length) return { ...empty, skipped: "no_subscriptions" };

  const nowMs = input.nowMs ?? Date.now();
  let claim: ActivityClaimResult;
  try {
    claim = await input.repository.claimEvent({
      userId: input.userId,
      event: input.event,
      dedupeKey: input.dedupeKey,
      taskId: input.taskId ?? null,
      nowIso: new Date(nowMs).toISOString()
    });
  } catch {
    return { ...empty, skipped: "claim_failed" };
  }
  if (claim.status === "duplicate") return { ...empty, ok: true, skipped: "duplicate" };
  if (claim.status === "error") return { ...empty, skipped: "claim_failed" };

  const payload = JSON.stringify(input.payload);
  let sent = 0;
  const deadIds: string[] = [];
  const reasons: string[] = [];

  await Promise.allSettled(
    subscriptions.map(async (subscription) => {
      try {
        await input.transport.send(subscription, payload);
        sent++;
      } catch (error) {
        const status = (error as { statusCode?: number })?.statusCode;
        const message = (error as Error)?.message || "unknown";
        if (status === 404 || status === 410) deadIds.push(subscription.id);
        reasons.push(`${status || "ERR"}: ${message}`.slice(0, 160));
      }
    })
  );

  const nowIso = new Date().toISOString();
  try {
    await input.repository.updateLog(claim.claimId, {
      status: sent > 0 ? "sent" : "failed",
      attempts: 1,
      sentAt: sent > 0 ? nowIso : null,
      lastError: sent > 0 ? null : (reasons.join("; ") || "Push delivery failed.").slice(0, 1000),
      nowIso
    });
  } catch {
    /* The push was already attempted; a log write failure must not break the user action. */
  }

  let removed = 0;
  if (deadIds.length) {
    try {
      removed = await input.repository.deleteSubscriptions([...new Set(deadIds)]);
    } catch {
      /* Expired subscriptions are retried on the next delivery. */
    }
  }

  return { ok: sent > 0, sent, failed: reasons.length, removed, skipped: null };
}
