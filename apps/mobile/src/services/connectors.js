// Pure helpers shared by the Connectors screen and the Workspace composer.
// Everything here is defensive about the API payload: a connector missing a name or
// category must never crash a list render.

/** Keep only well-formed connector objects, with the fields the UI relies on filled in. */
export function normalizeConnectors(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter((c) => c && typeof c === 'object' && c.id != null)
    .map((c) => ({
      ...c,
      id: String(c.id),
      display_name: typeof c.display_name === 'string' && c.display_name ? c.display_name : String(c.id),
      category: typeof c.category === 'string' && c.category ? c.category : 'Other',
      credential_fields: Array.isArray(c.credential_fields) ? c.credential_fields : [],
      connected: !!c.connected,
      enabled: c.enabled !== false,
    }));
}

// A connector can be switched on unless it needs a server-wide OAuth app that isn't configured
// yet. (API-key connectors report configured=true: each user pastes their own key.)
export const isAvailable = (c) => c.auth_type === 'api_key' || !!c.configured;

export function fieldLabel(field) {
  return String(field).replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function categoriesOf(connectors) {
  return ['All', ...[...new Set(connectors.map((c) => c.category))].sort()];
}

/**
 * Filter + group for the list: [{ title, data }] sorted by category, and inside each
 * category connected first, then available, then "coming soon".
 */
export function groupConnectors(connectors, { search = '', filter = 'all', category = 'All' } = {}) {
  const q = search.trim().toLowerCase();
  const filtered = connectors.filter((c) => {
    if (q && !(c.display_name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q))) return false;
    if (category !== 'All' && c.category !== category) return false;
    if (filter === 'connected') return c.connected;
    return true;
  });
  const rank = (c) => (c.connected ? 0 : isAvailable(c) ? 1 : 2);
  const byCategory = {};
  for (const c of filtered) (byCategory[c.category] = byCategory[c.category] || []).push(c);
  return Object.entries(byCategory)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, data]) => ({
      title,
      data: data.sort((a, b) => rank(a) - rank(b) || a.display_name.localeCompare(b.display_name)),
    }));
}

// ---------- @-mentions (mirrors apps/web/src/components/MentionPicker.jsx) ----------

/** "@GitHub", "@GoogleCalendar": the typed handle for a connector, derived from its name. */
export function connectorHandle(c) {
  return String(c?.display_name || '').replace(/[^A-Za-z0-9]/g, '');
}

/** Connector ids @-mentioned in `text`, in order of appearance. */
export function extractMentions(text, connectors) {
  const found = [];
  for (const c of connectors || []) {
    const handle = connectorHandle(c);
    if (!handle) continue;
    const m = new RegExp(`(^|\\s)@${handle}(?![A-Za-z0-9_])`, 'i').exec(text || '');
    if (m) found.push({ id: c.id, at: m.index });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.id);
}

/** The "@query" fragment right before the caret, or null when the caret isn't inside a mention. */
export function activeMention(text, caret) {
  const m = /(^|\s)@([A-Za-z0-9_]*)$/.exec(String(text || '').slice(0, caret));
  if (!m) return null;
  const query = m[2];
  return { query, start: caret - query.length - 1 };
}

export function filterConnectors(connectors, query) {
  const q = String(query || '').toLowerCase();
  const rank = (c) => (c.connected ? 0 : c.mcp_status === 'ready' ? 1 : 2);
  return (connectors || [])
    .filter((c) => !q || connectorHandle(c).toLowerCase().includes(q) || c.display_name.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b) || a.display_name.localeCompare(b.display_name))
    .slice(0, 8);
}

/** Replace the "@query" being typed with the picked connector's handle. Returns {text, caret}. */
export function insertMention(text, mention, connector) {
  const insert = `@${connectorHandle(connector)} `;
  const end = mention.start + mention.query.length + 1;
  return { text: text.slice(0, mention.start) + insert + text.slice(end), caret: mention.start + insert.length };
}

export function removeMention(text, connector) {
  return text.replace(new RegExp(`(^|\\s)@${connectorHandle(connector)}(?![A-Za-z0-9_])\\s?`, 'i'), '$1');
}
