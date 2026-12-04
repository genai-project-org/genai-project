import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, ScrollView } from 'react-native';
import {
  AlertTriangle, Check, ChevronDown, ChevronRight, CircleDashed, ListChecks, Plug, RotateCw, X,
} from 'lucide-react-native';
import api from '../api';
import { colors, spacing, radii, fontSize, fonts } from '../theme';

const STATUS_LABEL = {
  pending: 'Queued', running: 'Running', done: 'Done', failed: 'Failed',
  needs_connect: 'Not connected', awaiting_confirm: 'Needs confirmation',
};

const TONE = {
  pending: colors.textMuted,
  running: colors.primary,
  done: colors.success,
  failed: colors.destructive,
  needs_connect: colors.primary,
  awaiting_confirm: colors.warning,
};

const toneOf = (status) => TONE[status] || colors.textMuted;

/** Anything the API might send, as text that is safe to put in a <Text>. */
function asText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

function formatMs(ms) {
  if (typeof ms !== 'number' || !isFinite(ms)) return null;
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Drop malformed entries and give every step an id, so a bad payload cannot break the list. */
export function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps
    .filter((s) => s && typeof s === 'object')
    .map((s, i) => ({ ...s, id: s.id != null ? String(s.id) : `step-${i}` }));
}

function StatusIcon({ status }) {
  const tone = toneOf(status);
  const size = 12;
  let icon = <CircleDashed color={tone} size={size} />;
  if (status === 'running') icon = <ActivityIndicator color={tone} size="small" style={{ transform: [{ scale: 0.6 }] }} />;
  else if (status === 'done') icon = <Check color={tone} size={size} />;
  else if (status === 'failed') icon = <X color={tone} size={size} />;
  else if (status === 'awaiting_confirm') icon = <AlertTriangle color={tone} size={size} />;
  else if (status === 'needs_connect') icon = <Plug color={tone} size={size} />;
  return (
    <View
      style={{
        height: 22, width: 22, borderRadius: 11, backgroundColor: tone + '26',
        alignItems: 'center', justifyContent: 'center',
      }}
    >
      {icon}
    </View>
  );
}

function Notice({ tone, children }) {
  return (
    <View
      style={{
        marginTop: 6, borderWidth: 1, borderColor: tone + '4d', backgroundColor: tone + '14',
        borderRadius: radii.md, paddingHorizontal: 10, paddingVertical: 8, gap: 8,
      }}
    >
      {children}
    </View>
  );
}

function ActionButton({ label, Icon, tone, filled, busy, onPress, testID }) {
  const fg = filled ? '#fff' : tone;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={busy}
      testID={testID}
      accessibilityRole="button"
      style={{
        alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32,
        paddingHorizontal: 12, borderRadius: radii.sm, borderWidth: 1, borderColor: tone,
        backgroundColor: filled ? tone : 'transparent', opacity: busy ? 0.6 : 1,
      }}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : <Icon color={fg} size={13} />}
      <Text style={{ color: fg, fontSize: fontSize.xs, fontWeight: '600' }}>{label}</Text>
    </TouchableOpacity>
  );
}

function Pre({ label, children }) {
  return (
    <View>
      <Text style={SECTION_LABEL}>{label}</Text>
      <ScrollView
        nestedScrollEnabled
        style={{ maxHeight: 180, marginTop: 2, borderRadius: radii.md, backgroundColor: colors.surfaceElevated }}
        contentContainerStyle={{ padding: 8 }}
      >
        <Text selectable style={{ color: colors.textMuted, fontSize: 11, fontFamily: fonts.mono }}>{children}</Text>
      </ScrollView>
    </View>
  );
}

const SECTION_LABEL = { color: colors.textDim, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' };

function Step({ step, last, onRetry, retrying, onConnect }) {
  const [open, setOpen] = useState(false);
  const status = step.status;
  const failed = status === 'failed';
  const tone = toneOf(status);
  const args = step.args && typeof step.args === 'object' ? step.args : {};
  const readable = Array.isArray(step.args_readable) ? step.args_readable.filter((a) => a && a.label != null) : [];
  const raw = asText(step.raw);
  const hasDetails = !!raw || Object.keys(args).length > 0 || !!step.error;
  const duration = formatMs(step.duration_ms);
  const connectorName = asText(step.connector_name) || asText(step.connector_id) || 'it';

  return (
    <View style={{ flexDirection: 'row', gap: 10 }} testID="workspace-step" accessibilityLabel={`${asText(step.title)}: ${STATUS_LABEL[status] || status}`}>
      <View style={{ alignItems: 'center' }}>
        <StatusIcon status={status} />
        {!last && <View style={{ flex: 1, width: 1, backgroundColor: colors.border, marginTop: 2 }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, paddingBottom: last ? 0 : 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '500', flexShrink: 1 }}>
            {asText(step.title) || asText(step.tool) || 'Step'}
          </Text>
          <View style={{ backgroundColor: tone + '1f', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 }}>
            <Text style={{ color: tone, fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase' }} testID="workspace-step-status">
              {STATUS_LABEL[status] || asText(status)}
            </Text>
          </View>
          {duration && <Text style={{ color: colors.textDim, fontSize: 11 }}>{duration}</Text>}
        </View>

        {readable.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {readable.map((a, i) => (
              <View
                key={`${asText(a.label)}-${i}`}
                style={{
                  flexDirection: 'row', gap: 4, maxWidth: '100%', borderWidth: 1, borderColor: colors.border,
                  backgroundColor: colors.surfaceElevated, borderRadius: radii.sm, paddingHorizontal: 6, paddingVertical: 2,
                }}
              >
                <Text style={{ color: colors.textDim, fontSize: 11 }}>{asText(a.label)}</Text>
                <Text style={{ color: colors.text, fontSize: 11, flexShrink: 1 }} numberOfLines={1}>{asText(a.value)}</Text>
              </View>
            ))}
          </View>
        )}

        {status === 'done' && !!step.summary && (
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs + 1, marginTop: 6, lineHeight: 17 }}>
            {asText(step.summary)}
          </Text>
        )}

        {status === 'needs_connect' && (
          <Notice tone={colors.primary}>
            {!!step.friendly_error && <Text style={{ color: colors.text, fontSize: 12 }}>{asText(step.friendly_error)}</Text>}
            <ActionButton
              label={`Connect ${connectorName}`}
              Icon={Plug}
              tone={colors.primary}
              filled
              onPress={() => onConnect?.(step.connector_id)}
              testID="workspace-step-connect"
            />
          </Notice>
        )}

        {status === 'awaiting_confirm' && (
          <Notice tone={colors.warning}>
            {!!step.friendly_error && <Text style={{ color: colors.warning, fontSize: 12 }}>{asText(step.friendly_error)}</Text>}
            <ActionButton
              label="Confirm and run"
              Icon={Check}
              tone={colors.warning}
              filled
              busy={retrying}
              onPress={() => onRetry(step)}
              testID="workspace-step-confirm"
            />
          </Notice>
        )}

        {failed && (
          <Notice tone={colors.destructive}>
            <Text style={{ color: colors.destructive, fontSize: 12 }}>
              {asText(step.friendly_error) || 'This step could not be completed.'}
            </Text>
            {step.retryable !== false && step.tool !== 'connect' && (
              <ActionButton
                label="Retry step"
                Icon={RotateCw}
                tone={colors.destructive}
                busy={retrying}
                onPress={() => onRetry(step)}
                testID="workspace-step-retry"
              />
            )}
          </Notice>
        )}

        {hasDetails && (status === 'done' || failed) && (
          <TouchableOpacity
            onPress={() => setOpen((o) => !o)}
            testID="workspace-step-details"
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, alignSelf: 'flex-start' }}
          >
            {open ? <ChevronDown color={colors.textDim} size={12} /> : <ChevronRight color={colors.textDim} size={12} />}
            <Text style={{ color: colors.textDim, fontSize: 11 }}>Raw details</Text>
          </TouchableOpacity>
        )}
        {open && (
          <View style={{ marginTop: 6, gap: 8 }}>
            <Pre label="Request">{`${asText(step.connector_id)}.${asText(step.tool)}(${asText(args)})`}</Pre>
            {!!raw && <Pre label={failed ? 'Error' : 'Response'}>{raw}</Pre>}
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * Timeline for a Workspace run: plan -> steps -> per-step result.
 * `steps` is an ordered array of step events (latest state per id); `plan` is {text, items}.
 * Retry / Confirm re-run one tool call via POST /mcp/steps/retry and show the new result in
 * place. `onConnect(connectorId)` is called by a step's "Connect X" button.
 */
export default function WorkspaceTimeline({ plan, steps, live = false, onConnect }) {
  const [overrides, setOverrides] = useState({});
  const [retryingId, setRetryingId] = useState(null);
  const [collapsed, setCollapsed] = useState(false);

  const list = normalizeSteps(steps);
  const planItems = Array.isArray(plan?.items) ? plan.items.filter((x) => x != null) : [];
  if (planItems.length === 0 && list.length === 0) return null;

  const merged = list.map((s) => overrides[s.id] || s);
  const done = merged.filter((s) => s.status === 'done').length;
  const failed = merged.filter((s) => s.status === 'failed').length;
  const running = merged.some((s) => s.status === 'running' || s.status === 'pending');

  const retry = async (step) => {
    setRetryingId(step.id);
    setOverrides((o) => ({ ...o, [step.id]: { ...step, status: 'running', friendly_error: null } }));
    try {
      const { data } = await api.post('/mcp/steps/retry', {
        connector_id: step.connector_id, tool: step.tool, args: step.args || {},
      });
      const next = data && typeof data === 'object' ? data : { status: 'failed', friendly_error: 'Unexpected response. Please try again.' };
      setOverrides((o) => ({ ...o, [step.id]: { ...next, id: step.id, index: step.index, title: step.title } }));
    } catch (e) {
      const detail = e?.response?.data?.detail;
      setOverrides((o) => ({
        ...o,
        [step.id]: {
          ...step, status: 'failed',
          friendly_error: typeof detail === 'string' ? detail : 'Retry failed. Please try again in a moment.',
        },
      }));
    } finally {
      setRetryingId(null);
    }
  };

  const summary = [
    merged.length > 0 ? `${done} of ${merged.length} step${merged.length === 1 ? '' : 's'} done` : '',
    failed > 0 ? `${failed} failed` : '',
  ].filter(Boolean).join(' · ');

  return (
    <View
      testID="workspace-timeline"
      style={{
        marginBottom: 10, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg,
        backgroundColor: colors.card, alignSelf: 'stretch',
      }}
    >
      <TouchableOpacity
        onPress={() => setCollapsed((c) => !c)}
        testID="workspace-timeline-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.md, minHeight: 44 }}
      >
        <ListChecks color={colors.primary} size={16} />
        <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: '600' }}>
          {live && running ? 'Working on it…' : 'Workspace run'}
        </Text>
        <Text style={{ flex: 1, color: colors.textDim, fontSize: fontSize.xs }} numberOfLines={1}>{summary}</Text>
        {collapsed ? <ChevronRight color={colors.textDim} size={16} /> : <ChevronDown color={colors.textDim} size={16} />}
      </TouchableOpacity>

      {!collapsed && (
        <View style={{ borderTopWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.lg }}>
          {planItems.length > 0 && (
            <View>
              <Text style={[SECTION_LABEL, { marginBottom: 6 }]}>Plan</Text>
              <View style={{ gap: 4 }}>
                {planItems.map((item, i) => (
                  <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
                    <View
                      style={{
                        height: 16, width: 16, borderRadius: 8, marginTop: 2, backgroundColor: colors.primaryDim,
                        alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: colors.primary, fontSize: 10 }}>{i + 1}</Text>
                    </View>
                    <Text style={{ flex: 1, color: colors.text, fontSize: fontSize.sm, lineHeight: 19 }}>{asText(item)}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
          {merged.length > 0 && (
            <View>
              <Text style={[SECTION_LABEL, { marginBottom: 8 }]}>Steps</Text>
              {merged.map((s, i) => (
                <Step
                  key={s.id}
                  step={s}
                  last={i === merged.length - 1}
                  onRetry={retry}
                  retrying={retryingId === s.id}
                  onConnect={onConnect}
                />
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
}
