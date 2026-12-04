import React from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { Plug, X } from 'lucide-react-native';
import { colors, spacing, radii, fontSize } from '../theme';
import ConnectorLogo from './ConnectorLogo';

function Badge({ c }) {
  const [label, fg, bg] = c.connected
    ? ['Connected', colors.success, colors.successDim]
    : c.mcp_status !== 'ready'
      ? ['Coming soon', colors.textMuted, colors.surfaceElevated]
      : ['Not connected', colors.primary, colors.primaryDim];
  return (
    <View style={{ backgroundColor: bg, borderRadius: radii.full, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ color: fg, fontSize: 10 }}>{label}</Text>
    </View>
  );
}

/** Filterable connector list shown above the composer while the user types "@...". */
export function MentionList({ items, onPick }) {
  if (!items || items.length === 0) return null;
  return (
    <View
      testID="mention-list"
      style={{
        marginHorizontal: spacing.md, marginTop: 8, maxHeight: 220, borderWidth: 1,
        borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surfaceElevated,
        overflow: 'hidden',
      }}
    >
      <ScrollView keyboardShouldPersistTaps="always">
        {items.map((c) => (
          <TouchableOpacity
            key={c.id}
            onPress={() => onPick(c)}
            testID={`mention-option-${c.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Mention ${c.display_name}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8 }}
          >
            <ConnectorLogo connector={c} size={24} />
            <Text style={{ flex: 1, color: colors.text, fontSize: fontSize.sm }} numberOfLines={1}>
              {c.display_name}
            </Text>
            <Badge c={c} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

/** The connectors currently @-mentioned in the draft, as removable chips. */
export function MentionChips({ ids, connectors, onRemove }) {
  if (!ids || ids.length === 0) return null;
  const byId = Object.fromEntries((connectors || []).map((c) => [c.id, c]));
  return (
    <View
      testID="mention-chips"
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: spacing.md, paddingTop: 8 }}
    >
      {ids.map((id) => {
        const c = byId[id];
        if (!c) return null;
        const tone = c.connected ? colors.primary : colors.warning;
        return (
          <View
            key={id}
            testID={`mention-chip-${id}`}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: tone + '66',
              backgroundColor: tone + '1a', borderRadius: radii.full, paddingLeft: 8, paddingRight: 4, paddingVertical: 3,
            }}
          >
            <Plug color={tone} size={12} />
            <Text style={{ color: tone, fontSize: fontSize.xs }}>
              @{c.display_name}{!c.connected ? ' · not connected' : ''}
            </Text>
            <TouchableOpacity
              onPress={() => onRemove(c)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={`Remove ${c.display_name}`}
              style={{ padding: 2 }}
            >
              <X color={tone} size={12} />
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}
