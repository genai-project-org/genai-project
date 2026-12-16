import { describe, expect, test } from 'vitest';
import { groupConversations } from './chatGroups';

// Wednesday 2026-12-16, 15:00 local time.
const NOW = new Date(2026, 11, 16, 15, 0, 0);
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).toISOString();
const conv = (id, updated_at, extra = {}) => ({ id, title: id, updated_at, ...extra });

const labels = (groups) => groups.map((g) => g.label);
const ids = (groups) => groups.map((g) => g.items.map((c) => c.id));

describe('groupConversations', () => {
  test('buckets by how recently a chat was updated, newest group first', () => {
    const groups = groupConversations([
      conv('today', at(2026, 12, 16, 9)),
      conv('yesterday', at(2026, 12, 15, 23)),
      conv('three-days', at(2026, 12, 13)),
      conv('twenty-days', at(2026, 11, 26)),
      conv('old', at(2026, 6, 1)),
    ], NOW);
    expect(labels(groups)).toEqual(['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older']);
    expect(ids(groups)).toEqual([['today'], ['yesterday'], ['three-days'], ['twenty-days'], ['old']]);
  });

  test('pinned chats get their own group first, whatever their age', () => {
    const groups = groupConversations([
      conv('pinned-old', at(2026, 1, 1), { pinned: true }),
      conv('today', at(2026, 12, 16, 8)),
    ], NOW);
    expect(labels(groups)).toEqual(['Pinned', 'Today']);
    expect(ids(groups)).toEqual([['pinned-old'], ['today']]);
  });

  test('empty groups are left out', () => {
    expect(labels(groupConversations([conv('today', at(2026, 12, 16, 1))], NOW))).toEqual(['Today']);
    expect(groupConversations([], NOW)).toEqual([]);
  });

  test('keeps the incoming order inside a group', () => {
    const groups = groupConversations([
      conv('b', at(2026, 12, 16, 11)),
      conv('a', at(2026, 12, 16, 10)),
    ], NOW);
    expect(ids(groups)).toEqual([['b', 'a']]);
  });

  test('a chat from late last night is Yesterday, not Today, across midnight', () => {
    const justAfterMidnight = new Date(2026, 11, 16, 0, 5);
    const groups = groupConversations([conv('late', at(2026, 12, 15, 23))], justAfterMidnight);
    expect(labels(groups)).toEqual(['Yesterday']);
  });

  test('a missing or invalid date lands in Older instead of throwing', () => {
    const groups = groupConversations([conv('none', undefined), conv('bad', 'not a date')], NOW);
    expect(labels(groups)).toEqual(['Older']);
    expect(ids(groups)).toEqual([['none', 'bad']]);
  });

  test('a date in the future counts as Today', () => {
    expect(labels(groupConversations([conv('future', at(2026, 12, 20))], NOW))).toEqual(['Today']);
  });
});
