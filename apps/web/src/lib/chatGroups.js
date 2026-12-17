// Groups the chat history like Claude's sidebar: Pinned, Today, Yesterday, Previous 7 days,
// Previous 30 days, Older. Days are calendar days in the user's local time, so a chat from
// 23:00 last night is "Yesterday" at 00:05, not "Today".

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function bucketFor(updatedAt, now) {
  const t = Date.parse(updatedAt);
  if (!updatedAt || Number.isNaN(t)) return 'Older';
  const daysAgo = Math.round((startOfDay(now) - startOfDay(new Date(t))) / DAY_MS);
  if (daysAgo <= 0) return 'Today'; // includes a clock-skewed future date
  if (daysAgo === 1) return 'Yesterday';
  if (daysAgo <= 7) return 'Previous 7 days';
  if (daysAgo <= 30) return 'Previous 30 days';
  return 'Older';
}

const ORDER = ['Pinned', 'Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older'];

/** @returns {{label: string, items: object[]}[]} non-empty groups in display order; input order is kept inside a group. */
export function groupConversations(items, now = new Date()) {
  const byLabel = new Map(ORDER.map((l) => [l, []]));
  for (const c of items || []) {
    byLabel.get(c.pinned ? 'Pinned' : bucketFor(c.updated_at, now)).push(c);
  }
  return ORDER.filter((l) => byLabel.get(l).length > 0).map((label) => ({ label, items: byLabel.get(label) }));
}
