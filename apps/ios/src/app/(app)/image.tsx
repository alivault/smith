/** One image, full screen, with pinch to zoom and Share. */
import { Image } from "expo-image"
import { router, Stack, useLocalSearchParams } from "expo-router"
import { StatusBar } from "expo-status-bar"
import {
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
} from "react-native"

export default function ImageScreen() {
  const { uri } = useLocalSearchParams<{ uri: string }>()
  const { width, height } = useWindowDimensions()
  return (
    <>
      <StatusBar style="light" />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Close"
          onPress={() => router.back()}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.arrow.up"
          accessibilityLabel="Share"
          onPress={() => void Share.share({ url: String(uri) })}
        />
      </Stack.Toolbar>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        maximumZoomScale={5}
        minimumZoomScale={1}
        centerContent
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
      >
        <Image
          source={{ uri: String(uri) }}
          style={{ width, height: height * 0.8 }}
          contentFit="contain"
          accessibilityLabel="Image"
        />
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  content: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
})
