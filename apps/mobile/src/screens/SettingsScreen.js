import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Alert, TouchableOpacity, Linking, ActivityIndicator } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { Sparkles, Zap, Cpu } from 'lucide-react-native';
import api, { API_BASE } from '../api';
import { errorDetail, isOutOfCredits } from '../apiError';
import { logout, setUser } from '../store/slices/authSlice';
import ScreenHeader from '../components/ScreenHeader';
import { Card, Button, Input, Label } from '../components/UI';
import { colors, spacing, fontSize, radii } from '../theme';

const AI_PROVIDERS = [
  { key: 'iema', label: 'IEMA (recommended)', Icon: Sparkles, desc: 'Data lake first, then random Claude/OpenAI.' },
  { key: 'claude', label: 'Claude', Icon: Cpu, desc: 'Anthropic Claude Haiku 4.5.' },
  { key: 'openai', label: 'OpenAI', Icon: Zap, desc: 'OpenAI GPT-4o mini.' },
];

export default function SettingsScreen({ navigation }) {
  const dispatch = useDispatch();
  const user = useSelector(s => s.auth.user);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [provider, setProvider] = useState(user?.ai_provider || 'iema');
  const [savingProv, setSavingProv] = useState(false);
  const [provNote, setProvNote] = useState(null);

  useEffect(() => { setProvider(user?.ai_provider || 'iema'); }, [user]);

  const saveProvider = async (p) => {
    if (p === provider || savingProv) return;
    const previous = provider;
    setProvider(p);
    setSavingProv(true);
    setProvNote(null);
    try {
      const { data } = await api.patch('/auth/me', { ai_provider: p });
      // setUser, not setAuth: setAuth throws on payload.tokens.access_token, so the redux
      // update would be lost.
      if (data && typeof data === 'object') dispatch(setUser(data));
      setProvNote({ ok: true, text: 'AI preference saved' });
    } catch (e) {
      // Roll the selection back so the screen never shows a provider the server did not accept.
      setProvider(previous);
      if (!isOutOfCredits(e)) setProvNote({ ok: false, text: errorDetail(e, 'Could not save your AI preference') });
    } finally { setSavingProv(false); }
  };

  const doDelete = () => {
    if (confirmText !== 'DELETE') { Alert.alert('Type DELETE', 'Please type DELETE to confirm'); return; }
    Alert.alert('Confirm account deletion', 'This action cannot be undone. All your data will be permanently removed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete permanently', style: 'destructive', onPress: async () => {
        setDeleting(true);
        try {
          await api.delete('/auth/me');
          dispatch(logout());
        } catch (e) {
          if (!isOutOfCredits(e)) Alert.alert('Error', errorDetail(e, 'Failed to delete account'));
        } finally { setDeleting(false); }
      }},
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Settings" navigation={navigation} />
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <Card>
          <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>AI Provider</Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4, marginBottom: spacing.md }}>
            Choose which model powers your AI experiences.
          </Text>
          {AI_PROVIDERS.map(p => {
            const active = provider === p.key;
            return (
              <TouchableOpacity key={p.key} onPress={() => saveProvider(p.key)} disabled={savingProv}
                testID={`provider-${p.key}`}
                accessibilityRole="radio" accessibilityState={{ selected: active, disabled: savingProv }}
                style={{ padding: 10, marginBottom: 6, borderRadius: radii.md, borderWidth: 1,
                  flexDirection: 'row', alignItems: 'center', gap: 10, opacity: savingProv && !active ? 0.6 : 1,
                  borderColor: active ? colors.primary : colors.border,
                  backgroundColor: active ? colors.primaryDim : 'transparent' }}>
                <View style={{ height: 32, width: 32, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: active ? colors.primaryDim : colors.surfaceElevated }}>
                  <p.Icon color={active ? colors.primary : colors.textMuted} size={16} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: active ? colors.primary : colors.text, fontSize: fontSize.sm, fontWeight: '500' }}>{p.label}</Text>
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 }}>{p.desc}</Text>
                </View>
                {active && (savingProv
                  ? <ActivityIndicator color={colors.primary} size="small" />
                  : <Text testID={`provider-active-${p.key}`} style={{ color: colors.primary, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' }}>Active</Text>)}
              </TouchableOpacity>
            );
          })}
          {provNote ? (
            <Text testID="provider-note" style={{ color: provNote.ok ? colors.success : colors.destructive, fontSize: fontSize.xs, marginTop: 4 }}>
              {provNote.text}
            </Text>
          ) : null}
        </Card>

        <Card>
          <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>Appearance</Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>
            IEMA.ai mobile uses your device's system theme (dark by default). You can change this in your device settings.
          </Text>
        </Card>

        <Card>
          <TouchableOpacity
            testID="privacy-policy-link"
            onPress={() => Linking.openURL(`${API_BASE.replace(/\/api\/?$/, '')}/privacy`)}
          >
            <Text style={{ color: colors.primary, fontSize: fontSize.md, fontWeight: '600' }}>Privacy Policy</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>
              What we collect, why, and how to delete your data.
            </Text>
          </TouchableOpacity>
        </Card>

        <Card style={{ borderColor: colors.destructive + '80', backgroundColor: colors.destructiveDim }}>
          <Text style={{ color: colors.destructive, fontSize: fontSize.lg, fontWeight: '600' }}>Danger zone</Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>
            Deleting your account is permanent. Your conversations, credits and payment history will be erased.
          </Text>
          <View style={{ marginTop: spacing.md, gap: 8 }}>
            <Label>Type DELETE to confirm</Label>
            <Input value={confirmText} onChangeText={setConfirmText} placeholder="DELETE" autoCapitalize="characters" testID="delete-confirm" />
            <Button title="Permanently delete account" variant="outline" onPress={doDelete} loading={deleting} testID="delete-account" />
          </View>
        </Card>

        <Button title="Sign out" variant="outline" onPress={() => dispatch(logout())} testID="sign-out" />

        <Text style={{ color: colors.textDim, fontSize: 11, textAlign: 'center', marginTop: 20 }}>IEMA.ai v2.0 · Build 1</Text>
      </ScrollView>
    </View>
  );
}
