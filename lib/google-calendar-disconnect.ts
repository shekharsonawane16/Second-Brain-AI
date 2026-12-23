export interface StoredGoogleConnectionTokens {
  access_token?: string | null;
  refresh_token?: string | null;
}

export interface DisconnectResult {
  ok: boolean;
  disconnected: boolean;
  revoked: boolean;
  error?: string;
  warning?: string;
}

export interface DisconnectAdapters {
  loadConnection(): Promise<{ data: StoredGoogleConnectionTokens | null; error?: { message?: string } | null }>;
  deleteConnection(): Promise<{ error?: { message?: string } | null; deletedCount?: number | null }>;
  revokeToken(token: string): Promise<boolean>;
  clearOAuthStates(): Promise<void>;
}

export async function disconnectGoogleCalendarForUser(adapters: DisconnectAdapters): Promise<DisconnectResult> {
  const loaded = await adapters.loadConnection();
  if (loaded.error) {
    return { ok: false, disconnected: false, revoked: false, error: loaded.error.message || "Could not load Google Calendar connection." };
  }
  const connection = loaded.data;
  if (!connection) {
    await adapters.clearOAuthStates();
    return { ok: true, disconnected: true, revoked: false };
  }

  const deletion = await adapters.deleteConnection();
  if (deletion.error) {
    return { ok: false, disconnected: false, revoked: false, error: deletion.error.message || "Could not remove Google Calendar connection." };
  }
  if (typeof deletion.deletedCount === "number" && deletion.deletedCount < 1) {
    return {
      ok: false,
      disconnected: false,
      revoked: false,
      error: "Google Calendar connection was not removed. Please try again."
    };
  }

  const tokens = [connection.refresh_token, connection.access_token].filter(
    (token, index, all): token is string => Boolean(token) && all.indexOf(token) === index
  );
  let revoked = false;
  for (const token of tokens) {
    try {
      if (await adapters.revokeToken(token)) revoked = true;
    } catch {
      /* local connection is already removed; revocation is best-effort */
    }
  }

  try {
    await adapters.clearOAuthStates();
  } catch {
    /* pending connect states expire automatically */
  }

  return {
    ok: true,
    disconnected: true,
    revoked,
    ...(tokens.length > 0 && !revoked
      ? { warning: "Disconnected in Second Brain AI, but Google did not confirm token revocation. You can remove app access from your Google Account." }
      : {})
  };
}
