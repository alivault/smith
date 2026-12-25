import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  LanIcon,
  ErrorLine,
  thingPage,
  type ThingSettingsProps,
  useAction,
} from "@earendil-works/pi-roam/v1/web"
import { useState } from "react"
import { type FieldsProps, overrideForm } from "../settings/override.tsx"
import { Button } from "../ui/button.tsx"
import { InputRow, PickRow, RowList, RowNote, ValueRow } from "../ui/rows.tsx"
import { labels, LimitsKind } from "./contract.ts"
import { FIRST, type Limits, parsePatterns } from "./values.ts"

const read = ["values"] as const
const counts = [1, 2, 3, 4, 6, 8, 12, 20]

function Fields({
  value: { subagents, copy },
  onChange,
  pending = false,
  errors,
}: FieldsProps<Limits>) {
  const text = copy.join(", ")
  const [draft, setDraft] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const listed = [...new Set([...counts, ...(subagents ? [subagents] : [])])]
  const save = () => {
    if (draft === undefined || !onChange) return
    const patterns = parsePatterns(draft)
    if (typeof patterns === "string") return setProblem(patterns)
    setProblem(undefined)
    setDraft(undefined)
    if (patterns.join() !== copy.join()) onChange({ copy: patterns })
  }
  const label = "Files to copy into new worktrees"
  const about = "Private files that Git leaves out, with commas between them."
  return (
    <>
      <RowList data={{ "data-smith-limits": "" }}>
        <PickRow
          label="Subagents at the same time"
          description="More have to wait until one is done."
          value={String(subagents)}
          options={[
            ...listed
              .sort((a, b) => a - b)
              .map((count) => ({ value: String(count), label: String(count) })),
            { value: "0", label: "No limit" },
          ]}
          presentation="dropdown"
          pending={pending}
          {...(onChange && {
            onPick: (picked: string) => onChange({ subagents: Number(picked) }),
          })}
          data={{ "data-smith-subagents": "" }}
        />
        {onChange ? (
          <InputRow
            label={label}
            description={about}
            value={draft ?? text}
            placeholder="None"
            onChange={(next) => {
              setDraft(next)
              setProblem(undefined)
            }}
            onSubmit={save}
            data={{ "data-smith-copy": "" }}
            end={
              draft !== undefined &&
              draft !== text && (
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={save}
                  className="pointer-coarse:h-10"
                >
                  Save
                </Button>
              )
            }
          />
        ) : (
          <ValueRow label={label} description={about} value={text || "None"} />
        )}
      </RowList>
      <ErrorLine text={problem ?? errors} />
      <RowNote>
        Only from the project's top folder, on this device. A star stands for
        anything: .env* also finds .env.local. Files already in the worktree
        stay as they are.
      </RowNote>
    </>
  )
}
function Settings({
  held,
  readOnly,
}: ThingSettingsProps<typeof LimitsKind, typeof read>) {
  const edit = readOnly ? undefined : held.can.edit
  const action = useAction(held)
  return (
    <Fields
      value={held.data.values}
      pending={action.pending}
      errors={action.error}
      onChange={
        edit && ((change) => void action.run((ctx) => edit.change(change, ctx)))
      }
    />
  )
}

export function registerLimits(self: FacetSelf) {
  thingPage(self, LimitsKind, {
    title: labels.message("title"),
    icon: LanIcon,
    views: [],
    configuration: true,
    make: { component: overrideForm(LimitsKind, FIRST, Fields) },
    settings: { component: Settings, read },
    hiddenLine: labels.message("hidden"),
  })
  return labels.translations
}
