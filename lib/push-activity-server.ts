import type { SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";
import {
  dispatchActivityPush,
  type ActivityDispatchResult,
  type ActivityEventType,
  type ActivityPreferences,
  type ActivityPushPayload,
  type ActivityPushRepository,
  type ActivityPushTransport,
  type ActivitySubscriptionRow
} from "@/lib/activity-notifications";
import { configureWebPush } from "@/lib/push-server";

export function createActivityPushRepository(admin: SupabaseClient): ActivityPushRepository {
  return {
    async getPreferences(userId) {
      const { data, error } = await admin
        .from("notification_preferences")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) {
        console.warn("activity push preferences read failed", error.code || "unknown");
        return null;
      }
      return (data as ActivityPreferences | null) || null;
    },

    async getSubscriptions(userId) {
      const { data, error } = await admin
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth")
        .eq("user_id", userId);
      if (error) {
        if (error.code === "42P01" || error.code === "PGRST205") return [];
        throw new Error(error.message);
      }
      return (data || []) as ActivitySubscriptionRow[];
    },

    async claimEvent(input) {
      const { data, error } = await admin
        .from("notification_logs")
        .upsert(
          {
            user_id: input.userId,
            task_id: input.taskId,
            kind: `activity_${input.event}`,
            dedupe_key: input.dedupeKey,
            status: "pending",
            attempts: 0,
            sent_at: null,
            last_error: null,
            updated_at: input.nowIso
          },
          { onConflict: "user_id,dedupe_key", ignoreDuplicates: true }
        )
        .select("id");
      if (error) {
        console.warn("activity push claim failed", error.code || "unknown");
        return { status: "error" };
      }
      if (!data || !data.length) return { status: "duplicate" };
      return { status: "claimed", claimId: (data[0] as { id: string }).id };
    },

    async updateLog(claimId, patch) {
      const { error } = await admin
        .from("notification_logs")
        .update({
          status: patch.status,
          attempts: patch.attempts,
          sent_at: patch.sentAt,
          last_error: patch.lastError,
          updated_at: patch.nowIso
        })
        .eq("id", claimId);
      if (error) console.warn("activity push log update failed", error.code || "unknown");
    },

    async deleteSubscriptions(ids) {
      if (!ids.length) return 0;
      const { data, error } = await admin
        .from("push_subscriptions")
        .delete()
        .in("id", ids)
        .select("id");
      if (error) {
        console.warn("activity push dead subscription cleanup failed", error.code || "unknown");
        return 0;
      }
      return data?.length || 0;
    }
  };
}

export function createWebPushActivityTransport(): ActivityPushTransport {
  return {
    isConfigured() {
      try {
        return configureWebPush() !== null;
      } catch {
        return false;
      }
    },
    async send(subscription, payload) {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        },
        payload,
        { TTL: 3600, urgency: "high" }
      );
    }
  };
}

export async function dispatchActivityEvent(input: {
  admin: SupabaseClient;
  userId: string;
  event: ActivityEventType;
  dedupeKey: string;
  payload: ActivityPushPayload;
  taskId?: string | null;
}): Promise<ActivityDispatchResult> {
  return dispatchActivityPush({
    userId: input.userId,
    event: input.event,
    dedupeKey: input.dedupeKey,
    payload: input.payload,
    taskId: input.taskId ?? null,
    repository: createActivityPushRepository(input.admin),
    transport: createWebPushActivityTransport()
  });
}
