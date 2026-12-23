"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { downloadFile, toCSV } from "@/lib/utils";
import { Activity, BellRing, BrainCircuit, Camera, ExternalLink, Link2, Loader2, Mail, RefreshCw, Settings as SettingsIcon, Smartphone, Unlink } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { UserAvatar } from "@/components/user-avatar";
import { enablePush, disablePush, getPushState, sendTestPush, type PushState } from "@/lib/push";
import type { NotificationPrefs } from "@/lib/types";
import { AiStatusBanner } from "@/components/ai-status-banner";
import { fetchAiStatus } from "@/lib/ai/client";
import type { AiStatus } from "@/lib/ai/types";
import {
  disconnectGoogleCalendar,
  fetchGoogleCalendarStatus,
  sendTestReminderEmail,
  startGoogleCalendarConnect,
  syncExistingTasksToGoogleCalendar,
  type GoogleCalendarStatus
} from "@/lib/calendar-client";

const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Australia/Sydney", "UTC"];
const GOOGLE_CALENDAR_WEB_URL = "https://calendar.google.com/calendar/u/0/r/month";

function GoogleCalendarBrandIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="shrink-0">
      <rect x="2.5" y="4" width="19" height="18" rx="3" fill="#fff" />
      <path d="M2.5 7A3 3 0 0 1 5.5 4h13a3 3 0 0 1 3 3v2.5h-19V7Z" fill="#4285F4" />
      <path d="M2.5 9.5h4V22h-1a3 3 0 0 1-3-3V9.5Z" fill="#34A853" />
      <path d="M17.5 9.5h4V19a3 3 0 0 1-3 3h-1V9.5Z" fill="#4285F4" />
      <path d="M6.5 18.5h4V22h-4v-3.5Z" fill="#FBBC04" />
      <path d="M10.5 18.5h7v3.5h-7v-3.5Z" fill="#EA4335" />
      <text x="12" y="16.7" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#4285F4" fontFamily="Arial, sans-serif">31</text>
    </svg>
  );
}

const PUSH_SLOTS = [
  { value: "06:00", label: "6:00 AM" },
  { value: "12:00", label: "12:00 PM" },
  { value: "18:00", label: "6:00 PM" }
];

const ACTIVITY_TOGGLES: Array<{
  key: keyof Pick<
    NotificationPrefs,
    | "activity_task_created"
    | "activity_note_created"
    | "activity_task_completed"
    | "activity_ai_tasks_prepared"
  >;
  label: string;
  description: string;
}> = [
  { key: "activity_task_created", label: "Task created", description: "When you add a new task." },
  { key: "activity_note_created", label: "Note created", description: "When you save a note." },
  { key: "activity_task_completed", label: "Task completed", description: "When you mark a task done." },
  { key: "activity_ai_tasks_prepared", label: "AI tasks prepared", description: "When AI Life Inbox prepares tasks for your review." }
];

function PushSection() {
  const { notifPrefs, updateNotifPrefs, pushToast, settings } = useStore();
  const [state, setState] = useState<PushState>("off");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => { getPushState().then(setState); }, []);

  const onEnable = async () => {
    setBusy(true);
    const res = await enablePush();
    setBusy(false);
    setState(res.state);
    if (res.error) {
      pushToast({ kind: "error", title: "Notifications", body: res.error });
      return;
    }
    pushToast({ kind: "success", title: "Push notifications enabled", body: "You'll be reminded at your chosen times." });
    setTesting(true);
    const t = await sendTestPush();
    setTesting(false);
    if (t.ok && t.warning) pushToast({ kind: "error", title: "Sent, but some devices failed", body: t.warning });
    else if (t.ok) pushToast({ kind: "success", title: "Test notification sent", body: "Check your notification tray." });
    else pushToast({ kind: "error", title: "Test failed", body: t.error });
  };

  const onDisable = async () => {
    setBusy(true);
    const res = await disablePush();
    setBusy(false);
    if (res.ok) {
      setState("off");
      pushToast({ kind: "info", title: "Push notifications turned off for this device" });
    } else {
      pushToast({ kind: "error", title: "Could not disable", body: res.error });
    }
  };

  const onTest = async () => {
    setTesting(true);
    const t = await sendTestPush();
    setTesting(false);
    if (t.ok && t.warning) pushToast({ kind: "error", title: "Sent, but some devices failed", body: t.warning });
    else if (t.ok) pushToast({ kind: "success", title: "Test notification sent", body: "Check your notification tray." });
    else pushToast({ kind: "error", title: "Test failed", body: t.error });
  };

  const on = state === "on";

  return (
    <section className="card space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><BellRing size={16} className="text-indigo-700 dark:text-indigo-400" /> Push notifications</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Get today&apos;s pending tasks on your phone and laptop — even when Second Brain AI is closed.
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : state === "denied" ? "bg-red-500/15 text-red-700 dark:text-red-400" : "bg-muted text-muted-foreground"}`}>
          {state === "on" ? "On" : state === "denied" ? "Blocked" : state === "unsupported" ? "Unsupported" : state === "needs-install" ? "Install first" : "Off"}
        </span>
      </div>

      <div className="rounded-lg border p-2.5 text-xs text-muted-foreground">
        {state === "needs-install" ? (
          <span className="flex items-start gap-2"><Smartphone size={14} className="mt-0.5 shrink-0" /> On iPhone, add Second Brain AI to your Home Screen first (Share → Add to Home Screen), then enable notifications here.</span>
        ) : state === "denied" ? (
          <div className="space-y-1.5">
            <p>Notifications are blocked for this site. To fix it:</p>
            <ol className="list-decimal space-y-0.5 pl-4">
              <li>Click the <b>lock / tune icon</b> at the left of the address bar.</li>
              <li>Set <b>Notifications</b> to <b>Allow</b> (Chrome: Site settings → Notifications).</li>
              <li>On Windows also check Settings → System → Notifications is turned on.</li>
              <li>Reload this page.</li>
            </ol>
            <button className="btn-ghost text-xs" onClick={() => window.location.reload()}>Reload page</button>
          </div>
        ) : state === "unsupported" ? (
          <span>This browser does not support web push. Use Chrome on Android or Safari on iOS 16.4+ (installed app).</span>
        ) : on ? (
          <span>This device is subscribed. Notifications are delivered by the Second Brain AI scheduler.</span>
        ) : (
          <span>Allow notifications when asked. On Android/desktop Chrome, Windows and macOS it appears as a normal system notification; on iPhone it requires the installed app.</span>
        )}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-medium">Notify me at</p>
        <div className="flex flex-wrap gap-1.5">
          {PUSH_SLOTS.map((s) => {
            const active = notifPrefs.push_slots.includes(s.value);
            return (
              <button
                key={s.value}
                onClick={() => updateNotifPrefs({
                  push_slots: active ? notifPrefs.push_slots.filter((x) => x !== s.value) : [...notifPrefs.push_slots, s.value].sort()
                })}
                className={`rounded-lg border px-2.5 py-1 text-xs ${active ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300" : "text-muted-foreground hover:bg-muted"}`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">Times use your timezone ({settings.timezone}).</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {on ? (
          <>
            <button className="btn-ghost text-xs" onClick={onDisable} disabled={busy}>{busy ? "Working…" : "Turn off on this device"}</button>
            <button className="btn-ghost flex items-center gap-1 text-xs" onClick={onTest} disabled={testing}>
              {testing && <Loader2 size={12} className="animate-spin" />} Send test notification
            </button>
          </>
        ) : (
          <button className="btn-primary flex items-center gap-1.5 text-xs" onClick={onEnable} disabled={busy || state === "unsupported" || state === "needs-install"}>
            {busy && <Loader2 size={13} className="animate-spin" />} Enable push notifications
          </button>
        )}
      </div>
    </section>
  );
}

function ActivityNotificationsSection() {
  const { notifPrefs, updateNotifPrefs } = useStore();
  const master = notifPrefs.activity_notifications_enabled;

  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold"><Activity size={16} className="text-indigo-700 dark:text-indigo-400" /> Activity notifications</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Real-time push updates after actions are saved — including while Second Brain AI is closed.
        </p>
      </div>

      <label className="flex items-start gap-2 rounded-lg border p-2.5 text-sm">
        <input
          type="checkbox"
          checked={master}
          onChange={(e) => updateNotifPrefs({ activity_notifications_enabled: e.target.checked })}
          className="mt-0.5 h-4 w-4 accent-indigo-500"
        />
        <span>
          <span className="block font-medium">Activity notifications</span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">Master switch for real-time activity alerts.</span>
        </span>
      </label>

      <div className={`grid gap-2 sm:grid-cols-2 ${master ? "" : "opacity-55"}`}>
        {ACTIVITY_TOGGLES.map((item) => (
          <label key={item.key} className="flex items-start gap-2 rounded-lg border p-2.5 text-sm">
            <input
              type="checkbox"
              checked={notifPrefs[item.key]}
              disabled={!master}
              onChange={(e) => updateNotifPrefs({ [item.key]: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-indigo-500"
            />
            <span>
              <span className="block font-medium">{item.label}</span>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">{item.description}</span>
            </span>
          </label>
        ))}
      </div>

      <p className="text-[11px] text-muted-foreground">
        Sent to your enabled devices after a change is saved. Requires push notifications enabled on this device above.
      </p>
    </section>
  );
}

function EmailRemindersSection() {
  const { cloudMode, user, pushToast, settings } = useStore();
  const [busy, setBusy] = useState(false);

  const onTest = async () => {
    if (!cloudMode) {
      pushToast({ kind: "info", title: "Sign in required", body: "Email reminders are available when you're signed in to a synced workspace." });
      return;
    }
    setBusy(true);
    const res = await sendTestReminderEmail();
    setBusy(false);
    if (res.ok) pushToast({ kind: "success", title: "Test email sent", body: `Check the inbox for ${res.to || user?.email || "your account"}.` });
    else pushToast({ kind: "error", title: "Test email failed", body: res.error });
  };

  return (
    <section className="card space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Mail size={16} className="text-indigo-700 dark:text-indigo-400" /> Email reminders</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Automatic emails 7 days, 3 days and 1 day before the deadline, plus on the deadline date.
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${cloudMode ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`}>
          {cloudMode ? "Synced" : "On this device"}
        </span>
      </div>
      <div className="rounded-lg border p-2.5 text-xs text-muted-foreground">
        {cloudMode ? (
          <span>
            Reminders are scheduled in your account and sent at 9:00 AM in your timezone (<b>{settings.timezone}</b>), even when the browser is closed.
            {" "}Recipient: <b>{user?.email || "your registered email"}</b>.
          </span>
        ) : (
          <span>Sign in to a synced workspace to schedule email reminders. Tasks saved only in this browser can&apos;t be emailed.</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-ghost flex items-center gap-1.5 text-xs" onClick={onTest} disabled={busy || !cloudMode}>
          {busy && <Loader2 size={12} className="animate-spin" />} Send test email
        </button>
        <span className="text-[11px] text-muted-foreground">Emails are delivered securely by our reminder service.</span>
      </div>
    </section>
  );
}

function GoogleCalendarSection() {
  const { cloudMode, pushToast } = useStore();
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const handledCallback = useRef(false);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (!cloudMode) {
      setLoading(false);
      return;
    }
    const seq = ++loadSeq.current;
    setLoading(true);
    const res = await fetchGoogleCalendarStatus();
    if (seq !== loadSeq.current) return;
    setStatus(res);
    setLoading(false);
  }, [cloudMode]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (handledCallback.current) return;
    const params = new URLSearchParams(window.location.search);
    const result = params.get("google_calendar");
    if (!result) return;
    handledCallback.current = true;
    const message = params.get("message");
    if (result === "connected") pushToast({ kind: "success", title: "Google Calendar connected" });
    else if (result === "error") pushToast({ kind: "error", title: "Google Calendar connection failed", body: message || "Try connecting again." });
    params.delete("google_calendar");
    params.delete("message");
    const qs = params.toString();
    window.history.replaceState({}, "", `/settings${qs ? `?${qs}` : ""}`);
    void load();
  }, [load, pushToast]);

  const onConnect = async () => {
    if (!cloudMode) {
      pushToast({ kind: "info", title: "Sign in required", body: "Google Calendar is available when you're signed in to a synced workspace." });
      return;
    }
    setBusy(true);
    const res = await startGoogleCalendarConnect();
    if (res.ok && res.url) {
      window.location.href = res.url;
      return;
    }
    setBusy(false);
    pushToast({ kind: "error", title: "Could not connect Google Calendar", body: res.error });
  };

  const onDisconnect = async () => {
    if (!window.confirm("Disconnect Google Calendar? Events already in Google Calendar will not be deleted.")) return;
    setBusy(true);
    const res = await disconnectGoogleCalendar();
    setBusy(false);
    if (res.ok && res.disconnected) {
      loadSeq.current++;
      setLoading(false);
      setStatus((prev) => ({
        ok: true,
        configured: prev?.configured,
        connected: false,
        google_email: null,
        calendar_id: null,
        connected_at: null
      }));
      pushToast({
        kind: "info",
        title: "Google Calendar disconnected",
        body: res.warning || "Existing Google Calendar events were kept."
      });
      void load();
    } else {
      pushToast({ kind: "error", title: "Could not disconnect", body: res.error || "Google Calendar connection was not removed." });
    }
  };

  const onSyncExisting = async () => {
    setSyncing(true);
    const res = await syncExistingTasksToGoogleCalendar();
    setSyncing(false);
    if (!res.ok) {
      pushToast({ kind: "error", title: "Could not sync existing tasks", body: res.error });
      return;
    }
    if (res.connected === false) {
      pushToast({ kind: "error", title: "Google Calendar is disconnected", body: "Reconnect before syncing existing tasks." });
      void load();
      return;
    }
    if (res.failed) {
      const succeeded = Math.max(0, (res.processed || 0) - res.failed);
      pushToast({
        kind: "error",
        title: `Synced ${succeeded} task${succeeded === 1 ? "" : "s"} with ${res.failed} failure${res.failed === 1 ? "" : "s"}`,
        body: `${res.errors?.[0]?.error || "Some tasks could not be synced."}${res.remaining ? ` ${res.remaining} task${res.remaining === 1 ? "" : "s"} still pending.` : ""}`
      });
      return;
    }
    if (!res.total_pending) {
      pushToast({ kind: "info", title: "Everything is already synced", body: "No pending or out-of-date calendar events were found." });
      return;
    }
    pushToast({
      kind: "success",
      title: `Synced ${res.processed || 0} task${res.processed === 1 ? "" : "s"}`,
      body: res.remaining
        ? `${res.remaining} more task${res.remaining === 1 ? "" : "s"} still pending — run again to continue.`
        : `${res.created || 0} created and ${res.updated || 0} updated in Google Calendar without duplicates.`
    });
  };

  const connected = Boolean(status?.connected);
  const configured = status?.configured === true;

  return (
    <section className="card space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><GoogleCalendarBrandIcon size={18} /> Google Calendar</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Create and update Google Calendar events for tasks with deadlines. Only events created by Second Brain AI are modified.
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${connected ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`}>
          {connected ? "Connected" : "Disconnected"}
        </span>
      </div>

      <div className="rounded-lg border p-2.5 text-xs text-muted-foreground">
        {!cloudMode ? (
          <span>Sign in to a synced workspace to connect Google Calendar.</span>
        ) : loading ? (
          <span className="flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Checking Google Calendar connection…</span>
        ) : status && !status.ok ? (
          <span className="text-red-700 dark:text-red-400">{status.error || "Could not load Google Calendar status."}</span>
        ) : connected ? (
          <span>
            Connected as <b>{status?.google_email || "Google account"}</b>. New tasks with deadlines create events; date/time edits update them.
          </span>
        ) : status?.configured === false ? (
          <span>Google Calendar connection isn&apos;t available right now. Please try again later.</span>
        ) : (
          <span>Connect your Google account to sync task deadlines to your primary Google Calendar. You can disconnect at any time.</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {configured && (
          <a
            href={GOOGLE_CALENDAR_WEB_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Google Calendar in a new tab"
            className="btn-ghost flex w-full items-center justify-center gap-1.5 border-blue-400/30 bg-blue-500/5 text-xs font-semibold hover:border-blue-400/60 hover:bg-blue-500/10 sm:w-auto"
          >
            <GoogleCalendarBrandIcon size={15} />
            Open Google Calendar
            <ExternalLink size={12} className="opacity-70" />
          </a>
        )}
        {connected ? (
          <>
            <button className="btn-ghost flex items-center gap-1.5 text-xs" onClick={onDisconnect} disabled={busy || syncing}>
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Unlink size={13} />} Disconnect Google Calendar
            </button>
            <button className="btn-ghost flex items-center gap-1.5 text-xs" onClick={onSyncExisting} disabled={busy || syncing}>
              {syncing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={13} />} Sync existing tasks
            </button>
          </>
        ) : (
          <button className="btn-primary flex items-center gap-1.5 text-xs" onClick={onConnect} disabled={busy || loading || !cloudMode}>
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={13} />} Connect Google Calendar
          </button>
        )}
      </div>
      {connected && (
        <p className="text-[11px] text-muted-foreground">
          Use “Sync existing tasks” to add pre-existing or previously failed tasks. It reuses stored event IDs and only
          touches events created by Second Brain AI, so it will not create duplicates or modify personal events.
        </p>
      )}
    </section>
  );
}

function AiSettingsSection() {
  const { settings, updateSettings } = useStore();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await fetchAiStatus());
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not check AI status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold"><BrainCircuit size={16} className="text-indigo-700 dark:text-indigo-400" /> AI intelligence</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          AI features run securely and use only your own workspace data. Your personal data is never exposed in the browser.
        </p>
      </div>

      <AiStatusBanner status={status} error={error} loading={loading} onRefresh={load} />

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs">AI response language
          <select
            value={settings.ai_language}
            onChange={(event) => updateSettings({ ai_language: event.target.value as typeof settings.ai_language })}
            className="input mt-1"
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी (Hindi)</option>
            <option value="mr">मराठी (Marathi)</option>
          </select>
          <span className="mt-1 block text-[10px] text-muted-foreground">Used for extraction summaries, assistant answers and breakdowns.</span>
        </label>
        <div className="text-xs">
          <span>Memory indexing</span>
          <label className="mt-2 flex items-start gap-2 rounded-lg border p-2.5">
            <input
              type="checkbox"
              checked={settings.ai_auto_index}
              onChange={(event) => updateSettings({ ai_auto_index: event.target.checked })}
              className="mt-0.5 h-4 w-4 accent-indigo-500"
            />
            <span>
              <span className="block font-medium">Index approved items automatically</span>
              <span className="mt-0.5 block text-[10px] text-muted-foreground">Creates semantic memory for approved inbox captures and AI-created tasks/notes.</span>
            </span>
          </label>
        </div>
      </div>

      <p className="rounded-lg border p-2.5 text-[10px] text-muted-foreground">
        AI assistance is managed automatically by your workspace. If a feature is briefly unavailable, your captures and notes remain saved and can be processed when it returns.
      </p>
    </section>
  );
}

export default function SettingsPage() {
  const {
    user, settings, updateSettings, notifPrefs, updateNotifPrefs,
    requestBrowserPermission, exportJSON, importTasks, tasks, signOut, pushToast,
    uploadAvatar, removeAvatar
  } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const avatarRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState("");

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    setAvatarBusy(true);
    const result = await uploadAvatar(file);
    setAvatarBusy(false);
    if (!result.ok) pushToast({ kind: "error", title: "Profile photo not updated", body: result.error || "Try another image." });
  };

  const handleAvatarRemove = async () => {
    setAvatarBusy(true);
    const result = await removeAvatar();
    setAvatarBusy(false);
    if (!result.ok) pushToast({ kind: "error", title: "Profile photo not removed", body: result.error || "Try again." });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        icon={SettingsIcon}
        title="Settings"
        subtitle="Profile, appearance, timezone, reminders and data controls."
      />

      <section className="card space-y-4 p-4">
        <h2 className="font-semibold">Profile</h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <UserAvatar
            name={settings.display_name || user?.display_name || "You"}
            src={user?.avatar_url}
            size={72}
            className="ring-2 ring-violet-400/30"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Profile photo</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">JPG, PNG or WebP up to 2 MB. Shown across your workspace and stored privately to your account.</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={avatarBusy || !user}
                onClick={() => avatarRef.current?.click()}
                className="btn-primary flex items-center gap-1.5 !py-2 text-xs disabled:opacity-50"
              >
                {avatarBusy ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
                {user?.avatar_url ? "Change photo" : "Upload photo"}
              </button>
              {user?.avatar_url && (
                <button type="button" disabled={avatarBusy} onClick={handleAvatarRemove} className="btn-ghost !py-2 text-xs text-muted-foreground hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50">
                  Remove photo
                </button>
              )}
              <input
                ref={avatarRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void handleAvatarFile(f); }}
              />
            </div>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs">Display name<input value={settings.display_name} onChange={(e) => updateSettings({ display_name: e.target.value })} className="input mt-1" placeholder={user?.display_name} /></label>
          <label className="text-xs">Email<input value={user?.email || ""} disabled className="input mt-1 opacity-60" /></label>
        </div>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Appearance & locale</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs">Theme
            <select value={settings.theme} onChange={(e) => updateSettings({ theme: e.target.value as typeof settings.theme })} className="input mt-1">
              <option value="dark">Dark (default)</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </select>
          </label>
          <label className="text-xs">Timezone (deadlines use this calendar date)
            <select value={settings.timezone} onChange={(e) => updateSettings({ timezone: e.target.value })} className="input mt-1">
              {TIMEZONES.map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
          </label>
          <label className="text-xs">Date format
            <select value={settings.date_format} onChange={(e) => updateSettings({ date_format: e.target.value as typeof settings.date_format })} className="input mt-1">
              <option value="dd/MM/yyyy">DD/MM/YYYY</option>
              <option value="MM/dd/yyyy">MM/DD/YYYY</option>
              <option value="yyyy-MM-dd">YYYY-MM-DD</option>
            </select>
          </label>
          <label className="text-xs">Default sort
            <select value={settings.default_sort} onChange={(e) => updateSettings({ default_sort: e.target.value as typeof settings.default_sort })} className="input mt-1">
              <option value="priority">Priority</option>
              <option value="deadline">Earliest deadline</option>
              <option value="created">Recently created</option>
              <option value="updated">Recently updated</option>
              <option value="alpha">Alphabetical</option>
            </select>
          </label>
          <label className="text-xs">Daily focus limit
            <input type="number" min={1} max={20} value={settings.daily_focus_limit} onChange={(e) => updateSettings({ daily_focus_limit: Number(e.target.value) || 5 })} className="input mt-1" />
          </label>
        </div>
      </section>

      <AiSettingsSection />

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Reminders</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={notifPrefs.enabled} onChange={(e) => updateNotifPrefs({ enabled: e.target.checked })} className="h-4 w-4 accent-indigo-500" />
          Enable in-app reminders
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={notifPrefs.overdue_alerts} onChange={(e) => updateNotifPrefs({ overdue_alerts: e.target.checked })} className="h-4 w-4 accent-indigo-500" />
          Alert when tasks become overdue
        </label>
        <div className="flex items-center gap-2 text-sm">
          <span>Remind me</span>
          {[0, 1, 3, 7].map((d) => (
            <label key={d} className="flex items-center gap-1 rounded-lg border px-2 py-1 text-xs">
              <input
                type="checkbox"
                checked={notifPrefs.days_before.includes(d)}
                onChange={(e) => {
                  const cur = notifPrefs.days_before;
                  updateNotifPrefs({ days_before: e.target.checked ? [...cur, d] : cur.filter((x) => x !== d) });
                }}
                className="accent-indigo-500"
              />{d === 0 ? "due day" : `${d}d before`}
            </label>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-ghost text-xs" onClick={requestBrowserPermission}>Enable browser notifications</button>
          <span className="text-xs text-muted-foreground">Status: {typeof Notification !== "undefined" ? Notification.permission : "unsupported"}. In-app reminders only fire while Second Brain AI is open — use push notifications below for background delivery.</span>
        </div>
      </section>

      <EmailRemindersSection />

      <PushSection />

      <ActivityNotificationsSection />

      <GoogleCalendarSection />

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Backup, export & import</h2>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost text-xs" onClick={() => downloadFile(`taskflow-backup-${new Date().toISOString().slice(0, 10)}.json`, exportJSON())}>Export JSON backup</button>
          <button
            className="btn-ghost text-xs"
            onClick={() => {
              const cols = ["id", "title", "description", "deadline_date", "status", "priority", "created_at", "completed_at"];
              downloadFile(`taskflow-tasks-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(tasks.map((t) => ({ ...t } as Record<string, unknown>)), cols), "text/csv");
            }}
          >Export CSV</button>
          <button className="btn-ghost text-xs" onClick={() => fileRef.current?.click()}>Import CSV / JSON</button>
          <input
            ref={fileRef} type="file" accept=".csv,.json" className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const text = await f.text();
              try {
                let arr: unknown[] = [];
                if (f.name.endsWith(".json")) {
                  const j = JSON.parse(text);
                  arr = Array.isArray(j) ? j : (j.tasks || []);
                } else {
                  const lines = text.split("\n").filter(Boolean);
                  const headers = lines[0].split(",").map((h) => h.trim());
                  arr = lines.slice(1).map((ln) => {
                    const cells = ln.split(",");
                    const o: Record<string, string> = {};
                    headers.forEach((h, i) => (o[h] = (cells[i] || "").trim()));
                    return o;
                  });
                }
                const r = importTasks(arr);
                pushToast({ kind: "success", title: `Imported ${r.ok}`, body: `${r.skipped} skipped (invalid/duplicate).` });
              } catch { pushToast({ kind: "error", title: "Import failed", body: "Invalid file format." }); }
              e.target.value = "";
            }}
          />
        </div>
        <p className="text-[11px] text-muted-foreground">JSON backups include tasks, sections, checklist notes, smart notes, projects, the knowledge library and focus sessions. Store the JSON file safely — restore via Import. Download backups regularly to keep your data safe.</p>
      </section>

      <section className="card space-y-3 border-red-500/30 p-4">
        <h2 className="font-semibold text-red-700 dark:text-red-400">Account</h2>
        <button className="btn-ghost text-xs" onClick={signOut}>Sign out (data is kept)</button>
        <div>
          <p className="text-xs text-muted-foreground">Clear data stored in this browser. Type <code>DELETE</code> to confirm. Synced account data is not affected.</p>
          <div className="mt-2 flex gap-2">
            <input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder="Type DELETE" className="input max-w-48" />
            <button
              disabled={confirmDelete !== "DELETE"}
              className="rounded-[10px] border border-red-500/40 px-4 py-2 text-sm text-red-700 dark:text-red-400 disabled:opacity-40"
              onClick={() => {
                Object.keys(localStorage).filter((k) => k.startsWith("tf:")).forEach((k) => localStorage.removeItem(k));
                location.href = "/login";
              }}
            >Erase local data</button>
          </div>
        </div>
      </section>
    </div>
  );
}
