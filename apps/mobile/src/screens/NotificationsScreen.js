import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, RefreshControl, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Bell, Trash2, CheckCheck } from 'lucide-react-native';
import api from '../api';
import { errorDetail, isOutOfCredits } from '../apiError';
import ScreenHeader from '../components/ScreenHeader';
import { Button } from '../components/UI';
import { colors, spacing, fontSize, radii } from '../theme';

// "Jan 5, 2026, 3:04 PM" style; never throws on a missing/garbled timestamp.
export function formatWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export default function NotificationsScreen({ navigation }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);

  const load = useCallback(async ({ pull = false } = {}) => {
    if (pull) setRefreshing(true);
    try {
      const { data } = await api.get('/notifications/');
      const list = Array.isArray(data?.items) ? data.items : [];
      setItems(list.filter((n) => n && n.id != null));
      setError(null);
    } catch (e) {
      setError(isOutOfCredits(e) ? null : errorDetail(e, 'Could not load notifications.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Each action updates the list straight away, then reconciles with the server.
  // On failure the reload restores the real state and a hint is shown.
  const run = async (optimistic, request, failText) => {
    setActionError(null);
    setItems(optimistic);
    try {
      await request();
    } catch (e) {
      if (!isOutOfCredits(e)) setActionError(errorDetail(e, failText));
    }
    load();
  };

  const markAll = () => run(
    (prev) => prev.map((n) => ({ ...n, read: true })),
    () => api.post('/notifications/mark-all-read'),
    'Could not mark notifications as read.',
  );
  const del = (id) => run(
    (prev) => prev.filter((n) => n.id !== id),
    () => api.delete(`/notifications/${id}`),
    'Could not delete that notification.',
  );
  const markRead = (id) => run(
    (prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)),
    () => api.post(`/notifications/${id}/read`),
    'Could not mark that notification as read.',
  );

  const anyUnread = items.some((n) => !n.read);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Notifications" navigation={navigation} right={
        anyUnread ? (
          <TouchableOpacity onPress={markAll} testID="notif-mark-all" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6 }}>
            <CheckCheck color={colors.primary} size={14} />
            <Text style={{ color: colors.primary, fontSize: fontSize.xs }}>Mark all</Text>
          </TouchableOpacity>
        ) : null
      } />
      {actionError ? (
        <Text testID="notif-action-error" style={{ color: colors.destructive, fontSize: fontSize.xs, paddingHorizontal: spacing.md, paddingTop: spacing.sm }}>
          {actionError}
        </Text>
      ) : null}
      {loading ? (
        <View style={{ alignItems: 'center', paddingTop: 80 }} testID="notif-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={{ padding: spacing.md, gap: 8 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load({ pull: true })} tintColor={colors.primary} />}
          ListHeaderComponent={error && items.length > 0 ? (
            <Text style={{ color: colors.destructive, fontSize: fontSize.xs }}>{error}</Text>
          ) : null}
          ListEmptyComponent={() => (error ? (
            <View style={{ alignItems: 'center', paddingTop: 80, gap: 12 }} testID="notif-error">
              <Bell color={colors.textDim} size={40} />
              <Text style={{ color: colors.textMuted, textAlign: 'center' }}>{error}</Text>
              <Button title="Try again" variant="outline" onPress={() => { setLoading(true); load(); }} style={{ paddingHorizontal: 24 }} testID="notif-retry" />
            </View>
          ) : (
            <View style={{ alignItems: 'center', paddingTop: 80 }}>
              <Bell color={colors.textDim} size={40} />
              <Text style={{ color: colors.textMuted, marginTop: 16 }}>No notifications yet</Text>
            </View>
          ))}
          renderItem={({ item }) => {
            const when = formatWhen(item.created_at);
            return (
              <TouchableOpacity
                onPress={() => !item.read && markRead(item.id)}
                activeOpacity={item.read ? 1 : 0.8}
                testID={`notif-${item.id}`}
                style={{
                  padding: spacing.md,
                  borderWidth: 1, borderRadius: radii.lg,
                  borderColor: item.read ? colors.border : colors.primary + '80',
                  backgroundColor: item.read ? colors.card : colors.primaryDim,
                  flexDirection: 'row', alignItems: 'flex-start', gap: 10,
                }}
              >
                <View style={{ height: 8, width: 8, borderRadius: 4, marginTop: 6, backgroundColor: item.read ? colors.textDim : colors.primary }} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '500' }}>{String(item.title ?? 'Notification')}</Text>
                  {item.body ? <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 2 }}>{String(item.body)}</Text> : null}
                  {when ? <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 4 }}>{when}</Text> : null}
                </View>
                <TouchableOpacity onPress={() => del(item.id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ padding: 4 }} testID={`notif-delete-${item.id}`} accessibilityLabel="Delete notification">
                  <Trash2 color={colors.textMuted} size={14} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </View>
  );
}
