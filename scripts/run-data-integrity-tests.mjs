import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canPurgeFromTrash } from "../lib/trash.ts";

const tests = [];
let passed = 0;
const failures = [];

function test(name, fn) {
  tests.push([name, fn]);
}

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

const migration = read("supabase/migrations/20261221000000_trash_and_avatars.sql");
const schema = read("supabase/schema.sql");
const store = read("lib/store.tsx");
const taskDetail = read("components/task-detail.tsx");
const taskRow = read("components/task-row.tsx");
const settings = read("app/settings/page.tsx");
const trashPage = read("app/trash/page.tsx");

test("permanent deletion is only allowed for items already in Trash", () => {
  assert.equal(canPurgeFromTrash({ trashed_at: "2026-12-20T10:00:00Z" }, true), true);
  assert.equal(canPurgeFromTrash({ trashed_at: "2026-12-20T10:00:00Z" }, false), false);
  assert.equal(canPurgeFromTrash({ trashed_at: null }, true), false);
  assert.equal(canPurgeFromTrash({}, true), false);
  assert.equal(canPurgeFromTrash(null, true), false);
  assert.equal(canPurgeFromTrash(undefined, true), false);
});

test("all store delete functions guard permanent deletion with canPurgeFromTrash", () => {
  for (const fn of ["deleteTask", "deleteProject", "deleteSmartNote", "deleteSavedLink"]) {
    const pattern = new RegExp(`const ${fn} = useCallback\\(\\(id: string, permanent = false\\) => \\{[\\s\\S]{0,220}?if \\(permanent && !canPurgeFromTrash\\(cur, true\\)\\) return;`);
    assert.match(store, pattern, `${fn} must reject permanent deletion unless the item is trashed`);
  }
});

test("the Trash page is the only UI caller requesting permanent deletion", () => {
  const files = [
    "app/knowledge/page.tsx",
    "app/notes/page.tsx",
    "app/projects/page.tsx",
    "app/projects/[id]/page.tsx",
    "app/trash/page.tsx",
    "components/task-detail.tsx",
    "components/task-row.tsx"
  ];
  for (const file of files) {
    const text = read(file);
    const permanentCalls = text.match(/delete(Task|Project|SmartNote|SavedLink)\([^)]*,\s*true\)/g) || [];
    if (file === "app/trash/page.tsx") {
      assert.equal(permanentCalls.length, 4, "Trash should permanently delete each supported item type");
    } else {
      assert.equal(permanentCalls.length, 0, `${file} must only move items to Trash`);
    }
  }
  assert.match(trashPage, /Nothing is erased automatically/i);
});

test("no Trash copy promises automatic deletion after 30 days", () => {
  assert.doesNotMatch(store, /within 30 days/i);
  assert.doesNotMatch(taskDetail, /within 30 days/i);
  assert.doesNotMatch(taskRow, /within 30 days/i);
  assert.doesNotMatch(trashPage, /within 30 days/i);
  assert.match(store, /Nothing is deleted automatically\. Restore it anytime\./);
});

test("emptyTrash persists relationship cleanup for notes, links and focus sessions", () => {
  const start = store.indexOf("const emptyTrash = useCallback");
  const end = store.indexOf("// ── focus", start);
  assert.ok(start > 0 && end > start, "emptyTrash function should be present");
  const body = store.slice(start, end);
  assert.match(body, /setTasks[\s\S]*?sbWrite\("tasks", "upsert"/);
  assert.match(body, /setSmartNotes[\s\S]*?sbWrite\("notes", "upsert"/);
  assert.match(body, /setSavedLinks[\s\S]*?sbWrite\("saved_links", "upsert"/);
  assert.match(body, /setFocusSessions[\s\S]*?sbWrite\("focus_sessions", "upsert"/);
  assert.match(body, /sbWrite\("tasks", "delete"/);
  assert.match(body, /sbWrite\("projects", "delete"/);
  assert.match(body, /sbWrite\("notes", "delete"/);
  assert.match(body, /sbWrite\("saved_links", "delete"/);
});

test("demo-mode avatar persistence reports browser storage failures", () => {
  assert.match(store, /function save\(key: string, val: unknown\): boolean \{\s*try \{ localStorage\.setItem\(key, JSON\.stringify\(val\)\); return true; \} catch \{ return false; \}/);
  assert.match(store, /if \(!save\("tf:demo-user", next\)\) \{\s*return \{ ok: false, error: "There isn't enough storage in this browser to save that photo\. Try a smaller image\." \};/);
  assert.match(store, /if \(!save\("tf:demo-user", next\)\) \{\s*return \{ ok: false, error: "Couldn't update your saved profile in this browser\. Please try again\." \};/);
});

test("avatar upload uses validated MIME, safe path helper and private bucket", () => {
  assert.match(store, /validateAvatarFile\(file, header\)/);
  assert.match(store, /avatarObjectPath\(user\.id, validation\.mime\)/);
  assert.match(store, /storage\.from\(AVATAR_BUCKET\)\.upload\(path, file, \{[\s\S]*?contentType: validation\.mime[\s\S]*?upsert: false/);
  assert.match(store, /createSignedUrl\(path, AVATAR_SIGNED_URL_TTL\)/);
  assert.match(store, /const header = file\.size > 0 \? new Uint8Array\(await file\.slice\(0, 12\)\.arrayBuffer\(\)\)/);
});

test("user-facing profile, settings and task-detail copy avoids setup jargon", () => {
  for (const text of [store, taskDetail, settings]) {
    assert.doesNotMatch(text, /Run the .*migration|Prompt \d|missing Supabase keys|on the server yet|Apply the notification reliability migration|SMTP_HOST|GOOGLE_CLIENT_ID|SUPABASE_SERVICE_ROLE_KEY/);
  }
  assert.match(taskDetail, /AI features aren't available right now/);
  assert.match(settings, /Google Calendar connection isn(?:'|&apos;)t available right now/);
});

test("API routes do not return setup or migration instructions", () => {
  const routes = [
    "app/api/ai/chat/route.ts",
    "app/api/ai/conversations/route.ts",
    "app/api/ai/conversations/[id]/route.ts",
    "app/api/ai/inbox/route.ts",
    "app/api/ai/inbox/[id]/route.ts",
    "app/api/ai/inbox/[id]/process/route.ts",
    "app/api/ai/memory/route.ts",
    "app/api/ai/relationships/route.ts",
    "app/api/calendar/google/connect/route.ts",
    "app/api/calendar/google/status/route.ts",
    "app/api/calendar/google/sync/route.ts",
    "app/api/calendar/google/sync-all/route.ts",
    "app/api/calendar/google/callback/route.ts",
    "app/api/push/public-key/route.ts",
    "app/api/push/test/route.ts",
    "app/api/reminders/test/route.ts"
  ];
  for (const route of routes) {
    const text = read(route);
    assert.doesNotMatch(text, /Run the .*migration|Prompt \d|SUPABASE_SERVICE_ROLE_KEY|SMTP_HOST|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|VAPID keys|environment variables are not configured|set up in the database/i, route);
  }
});

test("Trash/avatar migration is idempotent and schema-aligned", () => {
  for (const table of ["projects", "notes", "saved_links"]) {
    assert.match(migration, new RegExp(`alter table public\\.${table} add column if not exists trashed_at timestamptz;`));
    assert.match(migration, new RegExp(`create index if not exists ${table}_trashed_idx on public\\.${table}\\(user_id, trashed_at\\);`));
    assert.match(schema, new RegExp(`create table if not exists public\\.${table} \\([\\s\\S]*?trashed_at timestamptz`));
  }
  assert.match(migration, /alter table public\.profiles add column if not exists avatar_path text;/);
  assert.match(schema, /create table if not exists public\.profiles \([\s\S]*?avatar_path text/);
  assert.doesNotMatch(migration, /\b(drop table|truncate|delete from)\b/i);
});

test("avatar bucket is private, size-limited and owner-scoped in both migration and schema", () => {
  for (const sql of [migration, schema]) {
    assert.match(sql, /insert into storage\.buckets \(id, name, public, file_size_limit, allowed_mime_types\)/);
    assert.match(sql, /'avatars',\s*'avatars',\s*false,\s*2097152,\s*array\['image\/jpeg', 'image\/png', 'image\/webp'\]/);
    assert.match(sql, /on conflict \(id\) do update set\s+public = excluded\.public/);
    for (const [policy, action] of [["avatar own uploads", "insert"], ["avatar own reads", "select"], ["avatar own updates", "update"], ["avatar own deletes", "delete"]]) {
      assert.match(sql, new RegExp(`drop policy if exists "${policy}" on storage\\.objects;`));
      assert.match(sql, new RegExp(`create policy "${policy}" on storage\\.objects for ${action} to authenticated`));
    }
    const ownership = sql.match(/bucket_id = 'avatars' and \(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/g) || [];
    assert.ok(ownership.length >= 5, "avatar storage policies must scope access to the owner's folder");
  }
});

for (const [name, fn] of tests) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push([name, error]);
    console.error(`FAIL  ${name}`);
    console.error(error);
  }
}

console.log(`\nData integrity tests: ${passed}/${tests.length} passed`);
if (failures.length) process.exit(1);
