import {
  ActionRow,
  CheckRow,
  ChoiceRow,
  componentOf,
  ConfirmPopover,
  ConfirmSheet,
  ErrorLine,
  InputRow,
  PickRow,
  plugin,
  RowHeading,
  RowList,
  RowNote,
  RowSheet,
  SearchField,
  SheetFrame,
  SwitchRow,
  TextRow,
  ValueRow,
} from "@earendil-works/pi-roam/v1/web"
import type { ComponentProps } from "react"
import * as rows from "./rows.tsx"
import * as sheets from "./sheets.tsx"

// Every screen that describes itself with the host's row and sheet tokens is
// drawn with Smith's components: settings, sharing, adding and confirming.
const replaces = { replaces: true } as const
// Tokens from lib/settings-patch.mjs.
const things = plugin("pi.things")
const FoldRow =
  things.component<ComponentProps<typeof rows.FoldRow>>("smith-fold-row")
const ActRow =
  things.component<ComponentProps<typeof rows.ActRow>>("smith-act-row")
export const rowComponents = [
  componentOf(RowList, rows.RowList, replaces),
  componentOf(RowHeading, rows.RowHeading, replaces),
  componentOf(RowNote, rows.RowNote, replaces),
  componentOf(SwitchRow, rows.SwitchRow, replaces),
  componentOf(CheckRow, rows.CheckRow, replaces),
  componentOf(ValueRow, rows.ValueRow, replaces),
  componentOf(PickRow, rows.PickRow, replaces),
  componentOf(InputRow, rows.InputRow, replaces),
  componentOf(TextRow, rows.TextRow, replaces),
  componentOf(ActionRow, rows.ActionRow, replaces),
  componentOf(ChoiceRow, rows.ChoiceRow, replaces),
  componentOf(FoldRow, rows.FoldRow, replaces),
  componentOf(ActRow, rows.ActRow, replaces),
  componentOf(SearchField, rows.SearchField, replaces),
  componentOf(ErrorLine, rows.ErrorLine, replaces),
  componentOf(SheetFrame, sheets.SheetFrame, replaces),
  componentOf(RowSheet, sheets.RowSheet, replaces),
  componentOf(ConfirmSheet, sheets.ConfirmSheet, replaces),
  componentOf(ConfirmPopover, sheets.ConfirmPopover, replaces),
]
