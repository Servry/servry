// SPDX-License-Identifier: AGPL-3.0-or-later
// Text that someone typed but did not save yet. It survives a redraw of the page, a visit to another page and signing
// in again, and lives in the browser tab only (sessionStorage): closing the tab or signing out removes it.

const PREFIX = 'servry.draft.';

/** Drafts of the user that userId() returns; another user in the same tab never sees them. */
export function createDrafts(storage, userId) {
  const full = (key) => `${PREFIX}${userId() ?? ''}.${key}`;
  // Storage can be full or blocked by the browser; a draft that cannot be kept must never break the page.
  const attempt = (fn) => {
    try {
      return fn();
    } catch {
      return null;
    }
  };
  return {
    get: (key) => attempt(() => JSON.parse(storage().getItem(full(key)))) ?? null,
    set: (key, value) => void attempt(() => storage().setItem(full(key), JSON.stringify(value))),
    remove: (key) => void attempt(() => storage().removeItem(full(key))),
    /** Removes the drafts of every user in this tab. */
    clear: () =>
      void attempt(() => {
        const s = storage();
        const keys = Array.from({ length: s.length }, (_, i) => s.key(i));
        for (const k of keys) if (k.startsWith(PREFIX)) s.removeItem(k);
      }),
  };
}
