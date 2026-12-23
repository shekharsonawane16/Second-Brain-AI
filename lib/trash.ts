/** Permanent deletion is only allowed for an item that is already in Trash. */
export function canPurgeFromTrash(item: { trashed_at?: string | null } | null | undefined, permanent: boolean): boolean {
  return Boolean(permanent && item?.trashed_at);
}
