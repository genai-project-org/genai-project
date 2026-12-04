import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, SectionList, ScrollView, Switch, ActivityIndicator,
  Alert, Modal, KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, ChevronRight, Info, MessageSquare, Search, Send, X } from 'lucide-react-native';
import api from '../api';
import ScreenHeader from '../components/ScreenHeader';
import ConnectorLogo from '../components/ConnectorLogo';
import WorkspaceTimeline from '../components/WorkspaceTimeline';
import { Button, Input, Label } from '../components/UI';
import { colors, spacing, radii, fontSize } from '../theme';
import { categoriesOf, fieldLabel, groupConnectors, isAvailable, normalizeConnectors } from '../services/connectors';
import { connectWithOAuth } from '../services/connectorOAuth';

/** Readable message from an axios error (FastAPI `detail` may be a string, a list or an object). */
function errorText(e, fallback) {
  const detail = e?.response?.data?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') return detail[0].msg;
  if (typeof detail?.message === 'string') return detail.message;
  // Errors thrown by the OAuth helper carry their own message; raw network errors do not read well.
  if (!e?.response && !e?.isAxiosError && typeof e?.message === 'string' && e.message) return e.message;
  return fallback;
}

function Chip({ label, active, onPress, testID }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={{
        minHeight: 32, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radii.full, borderWidth: 1,
        borderColor: active ? colors.primary : colors.border,
        backgroundColor: active ? colors.primaryDim : 'transparent',
      }}
    >
      <Text style={{ color: active ? colors.text : colors.textMuted, fontSize: fontSize.xs + 1 }}>{label}</Text>
    </TouchableOpacity>
  );
}

function ConnectorRow({ c, connecting, toggling, onSwitch, first, last }) {
  const available = isAvailable(c);
  const paused = c.connected && !c.enabled;
  const on = c.connected && c.enabled;
  const statusLabel = !available && !c.connected
    ? 'Coming soon'
    : c.connected ? (paused ? 'Paused' : 'Connected') : 'Not connected';
  const dot = on ? colors.success : paused ? colors.warning : colors.borderStrong;
  return (
    <View
      testID={`connector-row-${c.id}`}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 12,
        backgroundColor: colors.card, borderColor: colors.border, borderLeftWidth: 1, borderRightWidth: 1,
        borderTopWidth: 1, borderBottomWidth: last ? 1 : 0,
        borderTopLeftRadius: first ? radii.lg : 0, borderTopRightRadius: first ? radii.lg : 0,
        borderBottomLeftRadius: last ? radii.lg : 0, borderBottomRightRadius: last ? radii.lg : 0,
        opacity: available || c.connected ? 1 : 0.6,
      }}
    >
      <ConnectorLogo connector={c} size={32} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: colors.text, fontSize: fontSize.sm + 1, fontWeight: '500' }} numberOfLines={1}>
          {c.display_name}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
          <View style={{ height: 8, width: 8, borderRadius: 4, backgroundColor: dot }} />
          <Text
            testID={`connector-status-${c.id}`}
            style={{ color: on ? colors.text : colors.textMuted, fontSize: fontSize.xs, flexShrink: 1 }}
            numberOfLines={1}
          >
            {statusLabel}
            {c.connected && typeof c.external_label === 'string' && c.external_label ? ` · ${c.external_label}` : ''}
          </Text>
        </View>
      </View>
      {connecting && <ActivityIndicator size="small" color={colors.textMuted} />}
      <Switch
        testID={`connector-switch-${c.id}`}
        value={on}
        disabled={!(available || c.connected) || connecting || toggling}
        onValueChange={(checked) => onSwitch(c, checked)}
        trackColor={{ false: colors.borderStrong, true: colors.primary }}
        thumbColor="#ffffff"
        ios_backgroundColor={colors.borderStrong}
        accessibilityLabel={`${on ? 'Disconnect' : 'Connect'} ${c.display_name}${available || c.connected ? '' : ', coming soon'}`}
      />
    </View>
  );
}

function Sheet({ visible, title, description, onClose, children }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, backgroundColor: '#000000a0', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl,
              borderWidth: 1, borderColor: colors.border, padding: spacing.lg,
              paddingBottom: Math.max(insets.bottom, spacing.lg), maxHeight: '90%',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <Text style={{ flex: 1, color: colors.text, fontSize: fontSize.lg, fontWeight: '600' }}>{title}</Text>
              <TouchableOpacity
                onPress={onClose}
                accessibilityLabel="Close"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={{ padding: 4 }}
              >
                <X color={colors.textMuted} size={20} />
              </TouchableOpacity>
            </View>
            {!!description && (
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 6, lineHeight: 19 }}>{description}</Text>
            )}
            <ScrollView keyboardShouldPersistTaps="handled" style={{ marginTop: spacing.lg }} contentContainerStyle={{ gap: spacing.md }}>
              {children}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function ConnectorsScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [connectors, setConnectors] = useState([]);
  const [connectingId, setConnectingId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | connected
  const [category, setCategory] = useState('All');
  const [notice, setNotice] = useState(null);
  const noticeTimer = useRef(null);

  // Switching an API-key connector on opens this sheet for the key(s) to paste.
  const [apiKeyConnector, setApiKeyConnector] = useState(null);
  const [apiKeyDraft, setApiKeyDraft] = useState({});
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [apiKeyError, setApiKeyError] = useState(null);

  // Shopify/Zendesk-style connectors: ask for the store/subdomain before opening the browser.
  const [domainConnector, setDomainConnector] = useState(null);
  const [domainDraft, setDomainDraft] = useState('');

  const [quickOpen, setQuickOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);

  const flash = (message) => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  };
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  const loadConnectors = useCallback(async () => {
    try {
      const { data } = await api.get('/mcp/connectors');
      setConnectors(normalizeConnectors(data));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e, 'Could not load connectors. Check your connection and try again.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadConnectors();
    // Refresh when the user comes back to this screen from elsewhere in the drawer.
    return navigation?.addListener?.('focus', loadConnectors);
  }, [navigation, loadConnectors]);

  const connect = async (connector, domain) => {
    setConnectingId(connector.id);
    try {
      const res = await connectWithOAuth(connector, domain);
      if (res.status === 'connected') flash(`${connector.display_name} connected`);
    } catch (e) {
      Alert.alert('Connection failed', errorText(e, 'Could not connect. Please try again.'));
    } finally {
      setConnectingId(null);
      loadConnectors();
    }
  };

  const disconnect = async (connector) => {
    setTogglingId(connector.id);
    try {
      await api.delete(`/mcp/connections/${connector.id}`);
      flash(`${connector.display_name} disconnected`);
    } catch (e) {
      Alert.alert('Could not disconnect', errorText(e, 'Please try again.'));
    } finally {
      setTogglingId(null);
      loadConnectors();
    }
  };

  const toggleEnabled = async (connectorId, enabled) => {
    setTogglingId(connectorId);
    setConnectors((prev) => prev.map((c) => (c.id === connectorId ? { ...c, enabled } : c)));
    try {
      await api.patch(`/mcp/connections/${connectorId}/toggle`, { enabled });
    } catch (e) {
      setConnectors((prev) => prev.map((c) => (c.id === connectorId ? { ...c, enabled: !enabled } : c)));
      Alert.alert('Could not update', errorText(e, 'Please try again.'));
    } finally {
      setTogglingId(null);
    }
  };

  const openApiKeySheet = (connector) => {
    setApiKeyDraft({});
    setApiKeyError(null);
    setApiKeyConnector(connector);
  };

  const openDomainSheet = (connector) => {
    setDomainDraft('');
    setDomainConnector(connector);
  };

  // The single entry point for every row's switch.
  const onSwitch = (c, checked) => {
    if (!checked) {
      if (!c.connected) return;
      Alert.alert(
        `Disconnect ${c.display_name}?`,
        `The assistant will lose access to ${c.display_name} and your saved credentials will be deleted. You can connect it again any time.`,
        [
          { text: 'Keep connected', style: 'cancel' },
          { text: 'Disconnect', style: 'destructive', onPress: () => disconnect(c) },
        ],
      );
      return;
    }
    if (c.connected) return toggleEnabled(c.id, true); // paused -> active again
    if (c.auth_type === 'api_key') return openApiKeySheet(c);
    if (c.requires_domain) return openDomainSheet(c);
    return connect(c);
  };

  const submitDomain = () => {
    const domain = domainDraft.trim();
    if (!domain || !domainConnector) return;
    const connector = domainConnector;
    setDomainConnector(null);
    connect(connector, domain);
  };

  const apiKeyFields = apiKeyConnector?.credential_fields || [];
  const apiKeyReady = apiKeyFields.length > 0 && apiKeyFields.every((f) => String(apiKeyDraft[f] || '').trim());

  const submitApiKey = async () => {
    if (!apiKeyConnector || !apiKeyReady) return;
    setSavingApiKey(true);
    setApiKeyError(null);
    try {
      await api.post(`/mcp/connections/${apiKeyConnector.id}/api-key`, { values: apiKeyDraft });
      flash(`${apiKeyConnector.display_name} connected`);
      setApiKeyConnector(null);
      loadConnectors();
    } catch (e) {
      setApiKeyError(errorText(e, 'Could not connect. Check the values and try again.'));
    } finally {
      setSavingApiKey(false);
    }
  };

  const runPrompt = async () => {
    if (!prompt.trim() || running) return;
    setRunning(true);
    setResult(null);
    try {
      const { data } = await api.post('/mcp/prompt', { prompt: prompt.trim() });
      setResult(data && typeof data === 'object' ? data : { reply: String(data ?? '') });
    } catch (e) {
      Alert.alert('Could not run prompt', errorText(e, 'Please try again.'));
    } finally {
      setRunning(false);
    }
  };

  // Arriving from a Workspace step's "Connect X" button: jump straight into that connector's
  // connect flow (the user already asked for it by tapping the button).
  const pendingConnect = route?.params?.connect;
  const handledConnect = useRef(null);
  useEffect(() => {
    if (!pendingConnect || loading || handledConnect.current === pendingConnect) return;
    const c = connectors.find((x) => x.id === pendingConnect);
    if (!c) return;
    handledConnect.current = pendingConnect;
    navigation?.setParams?.({ connect: undefined });
    setFilter('all');
    setCategory('All');
    setSearch(c.display_name);
    if (c.connected && c.enabled) flash(`${c.display_name} is already connected`);
    else if (!isAvailable(c) && !c.connected) flash(`${c.display_name} is coming soon`);
    else onSwitch(c, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingConnect, loading, connectors]);
  useEffect(() => {
    if (!pendingConnect) handledConnect.current = null;
  }, [pendingConnect]);

  const categories = useMemo(() => categoriesOf(connectors), [connectors]);
  const sections = useMemo(
    () => groupConnectors(connectors, { search, filter, category }),
    [connectors, search, filter, category],
  );
  const connectedCount = connectors.filter((c) => c.connected && c.enabled).length;
  const filtersActive = !!search.trim() || filter !== 'all' || category !== 'All';
  const clearFilters = () => { setSearch(''); setFilter('all'); setCategory('All'); };

  const header = (
    <ScreenHeader
      title="Connectors"
      navigation={navigation}
      right={(
        <TouchableOpacity
          onPress={() => navigation.navigate('AI Workspace')}
          testID="connectors-open-workspace"
          accessibilityRole="button"
          accessibilityLabel="Open AI Workspace"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 8 }}
        >
          <MessageSquare color={colors.primary} size={16} />
          <Text style={{ color: colors.primary, fontSize: fontSize.sm, fontWeight: '500' }}>Workspace</Text>
        </TouchableOpacity>
      )}
    />
  );

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} testID="connectors-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      </View>
    );
  }

  if (loadError && connectors.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.lg }} testID="connectors-error">
          <Text style={{ color: colors.textMuted, fontSize: fontSize.md, textAlign: 'center' }}>{loadError}</Text>
          <Button
            title="Try again"
            variant="outline"
            onPress={() => { setLoading(true); loadConnectors(); }}
            style={{ paddingHorizontal: spacing.xl }}
            testID="connectors-retry"
          />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}

      {!!notice && (
        <View
          accessibilityLiveRegion="polite"
          testID="connectors-notice"
          style={{ backgroundColor: colors.successDim, paddingHorizontal: spacing.lg, paddingVertical: 8 }}
        >
          <Text style={{ color: colors.success, fontSize: fontSize.sm }}>{notice}</Text>
        </View>
      )}
      {!!loadError && (
        <View style={{ backgroundColor: colors.destructiveDim, paddingHorizontal: spacing.lg, paddingVertical: 8 }}>
          <Text style={{ color: colors.destructive, fontSize: fontSize.sm }}>{loadError}</Text>
        </View>
      )}

      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ flex: 1, color: colors.textMuted, fontSize: fontSize.sm }}>
            Switch on the apps you use, then ask in AI Workspace.
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }} testID="connectors-count">
            <Text style={{ color: colors.text, fontWeight: '600' }}>{connectedCount}</Text> connected · {connectors.length} total
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 12,
              borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surface,
            }}
          >
            <Search color={colors.textDim} size={16} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search connectors"
              placeholderTextColor={colors.textDim}
              accessibilityLabel="Search connectors"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              testID="connectors-search"
              style={{ flex: 1, color: colors.text, fontSize: fontSize.md, paddingVertical: 0 }}
            />
            {!!search && (
              <TouchableOpacity
                onPress={() => setSearch('')}
                accessibilityLabel="Clear search"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <X color={colors.textDim} size={16} />
              </TouchableOpacity>
            )}
          </View>
          <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: 2 }}>
            {[['all', 'All'], ['connected', 'Connected']].map(([v, label]) => (
              <TouchableOpacity
                key={v}
                onPress={() => setFilter(v)}
                testID={`connectors-filter-${v}`}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === v }}
                style={{
                  height: 38, justifyContent: 'center', paddingHorizontal: 10, borderRadius: radii.sm,
                  backgroundColor: filter === v ? colors.primaryDim : 'transparent',
                }}
              >
                <Text style={{ color: filter === v ? colors.text : colors.textMuted, fontSize: fontSize.sm }}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingVertical: 10, gap: 6 }}
        >
          {categories.map((cat) => (
            <Chip key={cat} label={cat} active={category === cat} onPress={() => setCategory(cat)} testID={`connectors-category-${cat}`} />
          ))}
        </ScrollView>
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(c) => c.id}
        stickySectionHeadersEnabled={false}
        initialNumToRender={20}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); loadConnectors(); }}
            tintColor={colors.primary}
          />
        )}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}
        renderSectionHeader={({ section }) => (
          <Text
            style={{
              color: colors.textDim, fontSize: 11, fontWeight: '600', letterSpacing: 1.2, textTransform: 'uppercase',
              marginTop: spacing.md, marginBottom: 6, marginLeft: 4,
            }}
          >
            {section.title} · {section.data.length}
          </Text>
        )}
        renderItem={({ item, index, section }) => (
          <ConnectorRow
            c={item}
            first={index === 0}
            last={index === section.data.length - 1}
            connecting={connectingId === item.id}
            toggling={togglingId === item.id}
            onSwitch={onSwitch}
          />
        )}
        ListEmptyComponent={(
          <View
            testID="connectors-empty"
            style={{
              marginTop: spacing.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border,
              borderRadius: radii.lg, paddingVertical: 36, paddingHorizontal: spacing.lg, alignItems: 'center', gap: 8,
            }}
          >
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center' }}>
              {filtersActive ? 'No connectors match.' : 'No connectors are available yet.'}
            </Text>
            {filtersActive && (
              <TouchableOpacity onPress={clearFilters} testID="connectors-clear-filters" style={{ minHeight: 36, justifyContent: 'center' }}>
                <Text style={{ color: colors.primary, fontSize: fontSize.sm }}>Clear filters</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        ListFooterComponent={connectors.length > 0 ? (
          <View style={{ marginTop: spacing.xl, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg }}>
            <TouchableOpacity
              onPress={() => setQuickOpen((o) => !o)}
              testID="connectors-quick-test"
              accessibilityRole="button"
              accessibilityState={{ expanded: quickOpen }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12 }}
            >
              {quickOpen ? <ChevronDown color={colors.textMuted} size={16} /> : <ChevronRight color={colors.textMuted} size={16} />}
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, fontWeight: '500' }}>Quick test</Text>
            </TouchableOpacity>
            {quickOpen && (
              <View style={{ borderTopWidth: 1, borderColor: colors.border, padding: 12, gap: 12 }}>
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
                  Run one prompt against your connected apps directly. For everyday use, ask in AI Workspace.
                </Text>
                <Input
                  value={prompt}
                  onChangeText={setPrompt}
                  placeholder="e.g. What's on my calendar tomorrow?"
                  multiline
                  autoCapitalize="sentences"
                  style={{ minHeight: 76, textAlignVertical: 'top' }}
                  testID="connectors-quick-input"
                />
                <Button
                  title="Send"
                  onPress={runPrompt}
                  loading={running}
                  disabled={!prompt.trim()}
                  style={{ alignSelf: 'flex-start', height: 40, paddingHorizontal: spacing.lg }}
                  testID="connectors-quick-send"
                />
                {!!result && (
                  <View style={{ gap: 4 }}>
                    <WorkspaceTimeline
                      plan={result.plan}
                      steps={result.steps}
                      onConnect={(id) => navigation?.setParams?.({ connect: id })}
                    />
                    {typeof result.reply === 'string' && !!result.reply && (
                      <Text selectable style={{ color: colors.text, fontSize: fontSize.sm, lineHeight: 20 }}>{result.reply}</Text>
                    )}
                  </View>
                )}
              </View>
            )}
          </View>
        ) : null}
      />

      <Sheet
        visible={!!apiKeyConnector}
        title={`Connect ${apiKeyConnector?.display_name || ''}`}
        description={`Paste the value${apiKeyFields.length > 1 ? 's' : ''} you got from ${apiKeyConnector?.display_name || 'the service'}'s own dashboard. This is stored encrypted and only used on your behalf.`}
        onClose={() => !savingApiKey && setApiKeyConnector(null)}
      >
        {typeof apiKeyConnector?.notes === 'string' && !!apiKeyConnector.notes && (
          <View style={{ flexDirection: 'row', gap: 8, backgroundColor: colors.surfaceElevated, borderRadius: radii.md, padding: 10 }}>
            <Info color={colors.textMuted} size={14} style={{ marginTop: 2 }} />
            <Text style={{ flex: 1, color: colors.textMuted, fontSize: fontSize.xs, lineHeight: 16 }}>{apiKeyConnector.notes}</Text>
          </View>
        )}
        {apiKeyFields.length === 0 && (
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>
            This connector cannot be set up from the app yet.
          </Text>
        )}
        {apiKeyFields.map((field) => (
          <View key={field}>
            <Label>{fieldLabel(field)}</Label>
            <Input
              value={apiKeyDraft[field] || ''}
              onChangeText={(v) => setApiKeyDraft((prev) => ({ ...prev, [field]: v }))}
              // Mask secrets; ids, regions and domains stay readable so they can be checked.
              secureTextEntry={/key|secret|token|password/i.test(field)}
              autoComplete="off"
              accessibilityLabel={fieldLabel(field)}
              testID={`connector-credential-${field}`}
            />
          </View>
        ))}
        {!!apiKeyError && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.destructive, fontSize: fontSize.sm }} testID="connector-credential-error">
            {apiKeyError}
          </Text>
        )}
        <Button title="Connect" onPress={submitApiKey} loading={savingApiKey} disabled={!apiKeyReady} testID="connector-credential-submit" />
      </Sheet>

      <Sheet
        visible={!!domainConnector}
        title={`Connect ${domainConnector?.display_name || ''}`}
        description={`${domainConnector?.display_name || 'This service'} has its own login per account. Enter your ${String(domainConnector?.domain_label || 'domain').toLowerCase()} and we'll take you straight to their login screen.`}
        onClose={() => setDomainConnector(null)}
      >
        <View>
          <Label>{domainConnector?.domain_label || 'Domain'}</Label>
          <Input
            value={domainDraft}
            onChangeText={setDomainDraft}
            placeholder={domainConnector?.domain_placeholder || ''}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={submitDomain}
            accessibilityLabel={domainConnector?.domain_label || 'Domain'}
            testID="connector-domain-input"
          />
        </View>
        <Button title="Continue" onPress={submitDomain} disabled={!domainDraft.trim()} testID="connector-domain-submit" />
      </Sheet>
    </View>
  );
}
