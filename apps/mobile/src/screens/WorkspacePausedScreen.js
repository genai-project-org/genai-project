import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Wrench } from 'lucide-react-native';
import { colors, spacing, fontSize, radii } from '../theme';
import ScreenHeader from '../components/ScreenHeader';
import { WORKSPACE_PAUSED_MESSAGE, WORKSPACE_PAUSED_TITLE } from '../config/features';

export default function WorkspacePausedScreen({ navigation }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="workspace-paused">
      <ScreenHeader title="AI Workspace" navigation={navigation} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl }}>
        <Wrench color={colors.primary} size={36} />
        <Text style={{ color: colors.text, fontSize: fontSize.xl, fontWeight: '700', textAlign: 'center', marginTop: spacing.lg }}>
          {WORKSPACE_PAUSED_TITLE}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSize.md, textAlign: 'center', marginTop: spacing.sm }}>
          {WORKSPACE_PAUSED_MESSAGE}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: 'center', marginTop: spacing.sm }}>
          Your conversations, connected apps and credits are safe. Everything else on IEMA.ai is working as usual.
        </Text>
        <TouchableOpacity
          onPress={() => navigation.navigate('AI Studio')}
          testID="workspace-paused-open-studio"
          style={{ marginTop: spacing.lg, backgroundColor: colors.primary, borderRadius: radii.md, paddingVertical: 12, paddingHorizontal: 22 }}
        >
          <Text style={{ color: colors.primaryForeground || '#fff', fontWeight: '600' }}>Open AI Studio</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
