import {
  type FacetSelf,
  type IdOf,
  idOf,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import {
  CompressIcon,
  ErrorLine,
  RowList,
  SwitchRow,
  thingPage,
  type ThingSettingsProps,
  useAction,
  useThing,
  useThings,
} from "@earendil-works/pi-roam/v1/web"
import { useState } from "react"
import { type FieldsProps, overrideForm } from "../settings/override.tsx"
import { Button } from "../ui/button.tsx"
import { InputRow, PickRow, RowNote } from "../ui/rows.tsx"
import { ContextKind, labels } from "./contract.ts"
import {
  type Compaction,
  FIRST,
  formatTokens,
  HIGHEST,
  levelProblem,
  levels,
  parseTokens,
  policyFor,
} from "./levels.ts"

const presets = [100_000, 150_000, 200_000, 300_000, 500_000]
const near = "Near the model's limit"
const read = ["values"] as const

function Fields({
  value,
  onChange,
  pending = false,
  errors,
  row: Row = SwitchRow,
}: FieldsProps<Compaction>) {
  const { automatic, compactAt } = value
  // What is typed for a level of one's own, until it is saved.
  const [draft, setDraft] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const custom = draft !== undefined
  const listed = [
    ...new Set([...presets, ...(compactAt ? [compactAt] : [])]),
  ].sort((a, b) => a - b)
  const save = () => {
    const tokens = parseTokens(draft ?? "")
    const why = levelProblem(tokens)
    setProblem(why)
    if (why || tokens === undefined || !onChange) return
    if (tokens !== compactAt) onChange({ compactAt: tokens })
    setDraft(undefined)
  }
  return (
    <>
      <RowList data={{ "data-smith-compaction": "" }}>
        <Row
          label="Compact automatically"
          description="Summarize old messages to make room as an agent works."
          checked={automatic}
          onChange={onChange && ((on) => onChange({ automatic: on }))}
          disabled={pending}
          data={{ "data-smith-compact-switch": "" }}
        />
        {automatic && (
          <PickRow
            label="Compact at"
            description="How large the context may grow first."
            value={custom ? "custom" : String(compactAt)}
            options={[
              { value: "0", label: near },
              ...listed.map((tokens) => ({
                value: String(tokens),
                label: `${formatTokens(tokens)} tokens`,
              })),
              { value: "custom", label: "Custom…" },
            ]}
            presentation="dropdown"
            pending={pending}
            {...(onChange && {
              onPick: (picked: string) => {
                setProblem(undefined)
                if (picked === "custom")
                  return setDraft(compactAt ? formatTokens(compactAt) : "")
                setDraft(undefined)
                onChange({ compactAt: Number(picked) })
              },
            })}
            data={{ "data-smith-compact-at": "" }}
          />
        )}
        {automatic && custom && onChange && (
          <InputRow
            label="Tokens"
            value={draft}
            placeholder="200K"
            autoFocus
            onChange={setDraft}
            onSubmit={save}
            data={{ "data-smith-compact-tokens": "" }}
            end={
              <Button
                size="sm"
                onClick={save}
                disabled={pending || !draft.trim()}
                className="pointer-coarse:h-10"
              >
                Save
              </Button>
            }
          />
        )}
      </RowList>
      <ErrorLine text={problem ?? errors} />
      <RowNote>
        {!automatic
          ? "Agents stop with an error when their context is full. You can still type /compact in the message box."
          : compactAt
            ? `Works on every model with a larger window. The summary starts in the background ${formatTokens(policyFor(value, HIGHEST * 2).backgroundTokens)} earlier, so agents rarely wait for it.`
            : "Agents use almost all of the context first. A lower level keeps them faster and cheaper on models with a large window."}
      </RowNote>
    </>
  )
}

function Settings({
  held,
  readOnly,
}: ThingSettingsProps<typeof ContextKind, typeof read>) {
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

/**
 * Where agents at a place compact with a model of this window, once known. Null
 * when they do not.
 */
export function useLevels(
  workspace: WorkspaceId,
  size: number | null | undefined
) {
  const list = useThings(workspace, { kind: ContextKind })
  const row =
    list.kind === "ready"
      ? list.rows.findLast((each) => !each.hidden)
      : undefined
  const thing: IdOf<typeof ContextKind> | undefined =
    row && idOf(ContextKind, row)
  const hold = useThing(ContextKind, workspace, thing, read)
  if (!size || list.kind !== "ready") return
  if (thing && hold.kind !== "ready") return
  return (
    levels(hold.kind === "ready" ? hold.held.data.values : FIRST, size) ?? null
  )
}

export function registerContext(self: FacetSelf) {
  thingPage(self, ContextKind, {
    title: labels.message("title"),
    icon: CompressIcon,
    views: [],
    configuration: true,
    make: { component: overrideForm(ContextKind, FIRST, Fields) },
    settings: { component: Settings, read },
    hiddenLine: labels.message("hidden"),
  })
  return labels.translations
}
