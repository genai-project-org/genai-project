import {
  activeMention, categoriesOf, connectorHandle, extractMentions, fieldLabel, filterConnectors,
  groupConnectors, insertMention, isAvailable, normalizeConnectors, removeMention,
} from '../connectors';
import { avatarColor, isDarkHex, logoFor } from '../connectorLogos';

const RAW = [
  { id: 'github', display_name: 'GitHub', category: 'Developer', auth_type: 'oauth2', configured: true, connected: true, enabled: true, mcp_status: 'ready' },
  { id: 'google_calendar', display_name: 'Google Calendar', category: 'Productivity', auth_type: 'oauth2', configured: true, connected: false, mcp_status: 'ready' },
  { id: 'sendgrid', display_name: 'SendGrid', category: 'Marketing', auth_type: 'api_key', configured: true, connected: false, credential_fields: ['api_key'], mcp_status: 'ready' },
  { id: 'gitlab', display_name: 'GitLab', category: 'Developer', auth_type: 'oauth2', configured: false, connected: false, mcp_status: 'planned' },
];

describe('normalizeConnectors', () => {
  it('returns an empty list for anything that is not an array', () => {
    expect(normalizeConnectors(null)).toEqual([]);
    expect(normalizeConnectors({ detail: 'nope' })).toEqual([]);
    expect(normalizeConnectors('oops')).toEqual([]);
  });

  it('drops junk entries and fills in the fields the UI reads', () => {
    const out = normalizeConnectors([null, 'x', { display_name: 'No id' }, { id: 7 }, { id: 'a', enabled: false, connected: 1 }]);
    expect(out).toEqual([
      expect.objectContaining({ id: '7', display_name: '7', category: 'Other', credential_fields: [], connected: false, enabled: true }),
      expect.objectContaining({ id: 'a', connected: true, enabled: false }),
    ]);
  });
});

describe('list helpers', () => {
  const connectors = normalizeConnectors(RAW);

  it('knows which connectors can be switched on', () => {
    expect(connectors.map(isAvailable)).toEqual([true, true, true, false]);
  });

  it('lists categories with All first', () => {
    expect(categoriesOf(connectors)).toEqual(['All', 'Developer', 'Marketing', 'Productivity']);
  });

  it('groups by category, connected first and coming-soon last', () => {
    const sections = groupConnectors(connectors);
    expect(sections.map((s) => s.title)).toEqual(['Developer', 'Marketing', 'Productivity']);
    expect(sections[0].data.map((c) => c.id)).toEqual(['github', 'gitlab']);
  });

  it('filters by search text, category and connected state', () => {
    expect(groupConnectors(connectors, { search: ' git ' })[0].data).toHaveLength(2);
    expect(groupConnectors(connectors, { search: 'marketing' })[0].data[0].id).toBe('sendgrid');
    expect(groupConnectors(connectors, { category: 'Productivity' })).toHaveLength(1);
    expect(groupConnectors(connectors, { filter: 'connected' })).toEqual([{ title: 'Developer', data: [connectors[0]] }]);
    expect(groupConnectors(connectors, { search: 'zzz' })).toEqual([]);
  });

  it('labels credential fields', () => {
    expect(fieldLabel('api_key_secret')).toBe('Api Key Secret');
  });
});

describe('mentions', () => {
  const connectors = normalizeConnectors(RAW);

  it('derives a handle from the display name', () => {
    expect(connectorHandle(connectors[1])).toBe('GoogleCalendar');
    expect(connectorHandle(undefined)).toBe('');
  });

  it('finds the mention being typed before the caret', () => {
    expect(activeMention('hi @git', 7)).toEqual({ query: 'git', start: 3 });
    expect(activeMention('@', 1)).toEqual({ query: '', start: 0 });
    expect(activeMention('mail me@x', 9)).toBeNull();
    expect(activeMention('hi @git there', 13)).toBeNull();
    expect(activeMention('hi @git there', 7)).toEqual({ query: 'git', start: 3 });
  });

  it('ranks connected connectors first and matches handle or name', () => {
    expect(filterConnectors(connectors, 'git').map((c) => c.id)).toEqual(['github', 'gitlab']);
    expect(filterConnectors(connectors, 'google cal').map((c) => c.id)).toEqual(['google_calendar']);
    expect(filterConnectors(connectors, '').map((c) => c.id)).toEqual(['github', 'google_calendar', 'sendgrid', 'gitlab']);
    expect(filterConnectors(null, 'x')).toEqual([]);
  });

  it('inserts the picked handle in place of the query', () => {
    const text = 'ask @goo about it';
    const out = insertMention(text, activeMention(text, 8), connectors[1]);
    expect(out).toEqual({ text: 'ask @GoogleCalendar  about it', caret: 20 });
  });

  it('extracts mentioned ids in order of appearance, case-insensitively', () => {
    expect(extractMentions('@googlecalendar then @GitHub, please', connectors)).toEqual(['google_calendar', 'github']);
    expect(extractMentions('email a@github.com or @GitHubby', connectors)).toEqual([]);
    expect(extractMentions('', connectors)).toEqual([]);
    expect(extractMentions('@GitHub', null)).toEqual([]);
  });

  it('removes a mention from the draft', () => {
    expect(removeMention('ask @GitHub for issues', connectors[0])).toBe('ask for issues');
  });
});

describe('connector logos', () => {
  it('maps known ids to a simple-icons url and brand colour', () => {
    expect(logoFor('github')).toEqual({ url: 'https://cdn.jsdelivr.net/npm/simple-icons/icons/github.svg', hex: '181717' });
    expect(logoFor('unknown')).toBeNull();
    expect(logoFor(undefined)).toBeNull();
  });

  it('detects brand colours that are too dark for a dark background', () => {
    expect(isDarkHex('181717')).toBe(true);
    expect(isDarkHex('4285F4')).toBe(false);
  });

  it('gives every name a stable fallback colour', () => {
    expect(avatarColor('GitHub')).toBe(avatarColor('GitHub'));
    expect(avatarColor(undefined)).toMatch(/^#[0-9a-f]{6}$/);
  });
});
