import type { AnyKind, ThingId } from "@earendil-works/pi-roam/v1"
import {
  CheckRow,
  type MakeProps,
  SwitchRow,
  useMakeState,
  useOverriddenStart,
} from "@earendil-works/pi-roam/v1/web"
import { type ComponentType, useState } from "react"

/** What a setting's rows take, in Settings and in a "Change here" form. */
export type FieldsProps<Values> = {
  value: Values
  /** Left out: shown to a reader, or from the place it comes from. */
  onChange?: ((change: Partial<Values>) => void) | undefined
  pending?: boolean
  errors?: string | undefined
  /** A switch applies at once, a check box when the form is saved. */
  row?: typeof SwitchRow | typeof CheckRow
}
const read = ["values"] as const

/**
 * The form of a setting that a project or an agent can have its own of. It
 * starts from what applies there now.
 */
export function overrideForm<Values extends object>(
  kind: AnyKind,
  first: Values,
  Fields: ComponentType<FieldsProps<Values>>
) {
  type Make = MakeProps<Partial<Values>>
  function Draft({
    blocked,
    onState,
    prefill,
    start,
  }: Make & { start: Values }) {
    const [value, setValue] = useState<Values>({ ...start, ...prefill })
    useMakeState(onState, () => ({ kind: "ready", input: value }), [value])
    return (
      <Fields
        value={value}
        pending={blocked}
        row={CheckRow}
        onChange={
          blocked ? undefined : (change) => setValue({ ...value, ...change })
        }
      />
    )
  }
  function From({ thing, ...props }: Make & { thing: ThingId }) {
    const { start } = useOverriddenStart(
      kind,
      props.workspace,
      thing,
      read as never,
      (data) => (data as { values: Values }).values,
      first
    )
    return start === undefined ? null : <Draft {...props} start={start} />
  }
  return function OverrideForm({ overrides, ...props }: Make) {
    return overrides === undefined ? (
      <Draft {...props} start={first} />
    ) : (
      <From {...props} thing={overrides} />
    )
  }
}
