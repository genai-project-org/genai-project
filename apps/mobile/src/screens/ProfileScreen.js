import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Alert } from 'react-native';
import { useSelector, useDispatch } from 'react-redux';
import { MailCheck, ShieldCheck } from 'lucide-react-native';
import api from '../api';
import { errorDetail, isOutOfCredits } from '../apiError';
import { setUser } from '../store/slices/authSlice';
import ScreenHeader from '../components/ScreenHeader';
import { Card, Button, Input, Label } from '../components/UI';
import { colors, spacing, fontSize } from '../theme';

// Providers the backend can link (see LINK_ALLOWED_PROVIDERS in auth_routes.py).
const PROVIDERS = [
  { p: 'Google', key: 'google' },
  { p: 'Microsoft', key: 'microsoft' },
  { p: 'Apple', key: 'apple' },
  { p: 'GitHub', key: 'github' },
  { p: 'LinkedIn', key: 'linkedin' },
];

function Badge({ children, color = colors.textMuted, borderColor = colors.border, icon }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor }}>
      {icon}
      <Text style={{ color, fontSize: 11 }}>{children}</Text>
    </View>
  );
}

export default function ProfileScreen({ navigation }) {
  const user = useSelector((s) => s.auth.user);
  const dispatch = useDispatch();
  const [name, setName] = useState(user?.name || '');
  const [saving, setSaving] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [code, setCode] = useState('');
  const [showVerify, setShowVerify] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [linkedProviders, setLinkedProviders] = useState([]);

  useEffect(() => {
    api.get('/auth/me/linked')
      .then(({ data }) => {
        const linked = Array.isArray(data?.linked) ? data.linked : [];
        setLinkedProviders(linked.map((l) => l?.provider).filter(Boolean));
      })
      .catch(() => {});
  }, []);

  const refreshUser = async () => {
    const { data } = await api.get('/auth/me');
    if (data && typeof data === 'object') dispatch(setUser(data));
  };

  const trimmedName = String(name || '').trim();

  const save = async () => {
    if (!trimmedName) { Alert.alert('Name required', 'Please enter your name.'); return; }
    setSaving(true);
    try {
      const { data } = await api.patch('/auth/me', { name: trimmedName });
      if (data && typeof data === 'object') dispatch(setUser(data));
      Alert.alert('Saved', 'Profile updated');
    } catch (e) {
      if (!isOutOfCredits(e)) Alert.alert('Error', errorDetail(e, 'Failed to update'));
    } finally { setSaving(false); }
  };

  const sendCode = async () => {
    setSendingCode(true);
    try {
      const { data } = await api.post('/auth/send-verify-email');
      if (data?.already_verified) {
        // Verified elsewhere (e.g. on the web) since this session cached the user.
        await refreshUser().catch(() => {});
        setShowVerify(false);
        Alert.alert('Already verified', 'Your email is already verified.');
        return;
      }
      Alert.alert('Code sent', `A 6-digit code was sent to ${user?.email || 'your email'}`);
      setShowVerify(true);
    } catch (e) {
      if (!isOutOfCredits(e)) Alert.alert('Error', errorDetail(e, 'Failed to send code'));
    } finally { setSendingCode(false); }
  };

  const verify = async () => {
    setVerifying(true);
    try {
      await api.post('/auth/verify-email', { code });
    } catch (e) {
      setVerifying(false);
      if (!isOutOfCredits(e)) Alert.alert('Invalid code', errorDetail(e, 'Try again'));
      return;
    }
    // The code was accepted. A failed profile refresh must not read as "invalid code".
    try {
      await refreshUser();
    } catch {
      dispatch(setUser({ ...(user || {}), email_verified: true }));
    }
    setVerifying(false);
    setShowVerify(false);
    setCode('');
    Alert.alert('Email verified!', 'Your account is now verified.');
  };

  const cancelVerify = () => { setShowVerify(false); setCode(''); };

  // Fall back to the sign-in provider when the linked list could not be loaded.
  const isConnected = (key) => linkedProviders.includes(key) || user?.provider === key;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Profile" navigation={navigation} />
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }} keyboardShouldPersistTaps="handled">
        {!user?.email_verified && (
          <Card style={{ borderColor: colors.primary + '80', backgroundColor: colors.primaryDim }}>
            <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: '500' }}>Verify your email</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>We'll send a 6-digit code to {user?.email}</Text>
            <Button title={showVerify ? 'Resend code' : 'Send code'} onPress={sendCode} loading={sendingCode} style={{ marginTop: spacing.md, alignSelf: 'flex-start', paddingHorizontal: 24 }} testID="verify-send" />
            {showVerify && (
              <View style={{ marginTop: spacing.md, gap: 8 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>Enter the 6-digit code we sent. It expires in 15 minutes.</Text>
                <Input value={code} onChangeText={(v) => setCode(String(v).replace(/\D/g, '').slice(0, 6))} placeholder="000000" keyboardType="number-pad" maxLength={6} style={{ textAlign: 'center', fontSize: 24, letterSpacing: 8, fontFamily: 'Menlo' }} testID="verify-code" />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button title="Cancel" variant="outline" onPress={cancelVerify} style={{ flex: 1 }} testID="verify-cancel" />
                  <Button title="Verify" onPress={verify} loading={verifying} disabled={code.length !== 6} style={{ flex: 1 }} testID="verify-submit" />
                </View>
              </View>
            )}
          </Card>
        )}

        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
            <View style={{ height: 56, width: 56, borderRadius: 28, backgroundColor: colors.primaryDim, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: colors.primary, fontSize: 24, fontWeight: '600' }}>{String(user?.name || '?').charAt(0).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>{user?.name}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, flexShrink: 1 }} numberOfLines={1}>{user?.email}</Text>
                {user?.email_verified && <MailCheck color={colors.success} size={12} />}
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }} testID="profile-badges">
                {user?.role ? <Badge color={colors.text} borderColor={colors.borderStrong}>{String(user.role)}</Badge> : null}
                {user?.provider ? <Badge>{`via ${user.provider}`}</Badge> : null}
                {user?.email_verified ? (
                  <Badge color={colors.success} borderColor={colors.success + '55'} icon={<ShieldCheck color={colors.success} size={11} />}>verified</Badge>
                ) : null}
              </View>
            </View>
          </View>
          <View style={{ gap: 12 }}>
            <View>
              <Label>Full name</Label>
              <Input value={name} onChangeText={setName} autoCapitalize="words" testID="profile-name" />
            </View>
            <View>
              <Label>Email</Label>
              <Input value={user?.email || ''} editable={false} style={{ color: colors.textDim }} testID="profile-email" />
            </View>
            <Button title="Save changes" onPress={save} loading={saving} testID="profile-save" />
          </View>
        </Card>

        <Card>
          <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: '600', marginBottom: 8 }}>Connected accounts</Text>
          {PROVIDERS.map(({ p, key }, i) => {
            const connected = isConnected(key);
            return (
              <View key={key} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: i === PROVIDERS.length - 1 ? 0 : 1, borderColor: colors.border + '80' }}>
                <Text style={{ color: colors.text, fontSize: fontSize.sm }}>{p}</Text>
                <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: connected ? colors.success : colors.border }}>
                  <Text testID={`linked-${key}`} style={{ color: connected ? colors.success : colors.textDim, fontSize: 11 }}>{connected ? 'Connected' : 'Not connected'}</Text>
                </View>
              </View>
            );
          })}
        </Card>
      </ScrollView>
    </View>
  );
}
