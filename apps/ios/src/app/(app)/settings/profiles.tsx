/**
 * The tool profiles of the shown machine (`/api/profiles`): what each
 * profile removes or adds. An agent's profile is set in its Agent screen.
 */
import { Stack } from "expo-router"
import { useCallback } from "react"
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import {
  useServerValue,
  useSettingsApi,
  type ToolProfile,
} from "@/lib/settings"
import { GroupSection } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

function details(profile: ToolProfile) {
  const parts: string[] = []
  if (profile.removeTools?.length)
    parts.push(`Without: ${profile.removeTools.join(", ")}`)
  if (profile.extensions?.length)
    parts.push(`Extensions: ${profile.extensions.join(", ")}`)
  if (profile.loadTools?.length)
    parts.push(`Loads: ${profile.loadTools.join(", ")}`)
  if (profile.bash) parts.push(`Bash: ${profile.bash}`)
  return parts
}

export default function ProfilesScreen() {
  const api = useSettingsApi()
  const load = useCallback(() => api.profiles(), [api])
  const { value, error } = useServerValue(load)
  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: "Tool Profiles" }} />
      {!value ? (
        error ? (
          <Text style={styles.error}>{error}</Text>
        ) : (
          <ActivityIndicator style={styles.loading} />
        )
      ) : (
        <GroupSection footer="Choose the profile of an agent on its Agent screen. Change the profiles in the web app.">
          {value.profiles.map((profile) => (
            <View key={profile.name} style={styles.row}>
              <Text style={styles.name}>{profile.name}</Text>
              {profile.description ? (
                <Text style={styles.description}>{profile.description}</Text>
              ) : null}
              {details(profile).map((line) => (
                <Text key={line} style={styles.detail}>
                  {line}
                </Text>
              ))}
              {profile.instructions ? (
                <Text style={styles.instructions}>{profile.instructions}</Text>
              ) : null}
            </View>
          ))}
        </GroupSection>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  loading: { marginTop: 40 },
  error: { ...type.footnote, color: colors.red, margin: 20 },
  row: { paddingHorizontal: 18, paddingVertical: 12, gap: 4 },
  name: { ...type.headline, color: colors.label },
  description: { ...type.subheadline, color: colors.label },
  detail: { ...type.footnote, color: colors.secondaryLabel },
  instructions: {
    ...type.footnote,
    color: colors.secondaryLabel,
    fontStyle: "italic",
  },
})
