/**
 * A native segmented control (a SwiftUI `Picker` with the segmented
 * style), like the one in Mail or the App Store.
 */
import { Host, Picker, Text } from "@expo/ui/swift-ui"
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers"
import type { StyleProp, ViewStyle } from "react-native"

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
  style?: StyleProp<ViewStyle>
}) {
  return (
    <Host matchContents={{ vertical: true }} style={style}>
      <Picker
        selection={value}
        onSelectionChange={(next) => onChange(next as T)}
        modifiers={[pickerStyle("segmented")]}
      >
        {options.map((option) => (
          <Text key={option.value} modifiers={[tag(option.value)]}>
            {option.label}
          </Text>
        ))}
      </Picker>
    </Host>
  )
}
