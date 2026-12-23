import type { UserActivityEventType } from "@/lib/activity-notifications";
import { getSupabaseBrowser } from "@/lib/supabase";

export async function triggerActivityNotification(
  event: UserActivityEventType,
  entityId: string,
  entityType?: "note" | "task_note"
): Promise<void> {
  if (!entityId) return;
  const sb = getSupabaseBrowser();
  if (!sb) return;
  try {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch("/api/push/activity", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        event,
        entity_id: entityId,
        ...(entityType ? { entity_type: entityType } : {})
      }),
      keepalive: true
    });
  } catch {
    /* Activity notifications are best-effort and never block the saved action. */
  }
}
