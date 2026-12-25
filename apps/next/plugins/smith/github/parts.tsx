import { useLayoutEffect, useRef } from "react"
import { ArrowLeftIcon, ExternalLinkIcon } from "../ui/icons.ts"
import { Button } from "../ui/button.tsx"
import styles from "./github.module.css"

export function Back({
  label,
  onClick,
  disabled,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  return (
    <Button
      variant="ghost"
      size="sm"
      ref={ref}
      onClick={onClick}
      disabled={disabled}
      aria-label={`Back to ${label}`}
    >
      <ArrowLeftIcon aria-hidden="true" />
      {label}
    </Button>
  )
}
export function External({
  url,
  label,
  iconOnly = false,
}: {
  url: string | undefined
  label: string
  iconOnly?: boolean
}) {
  if (!url) return null
  return (
    <a
      className={styles.external}
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${label} on GitHub`}
      title={`Open ${label} on GitHub`}
    >
      {!iconOnly && <span>{label}</span>}
      <ExternalLinkIcon aria-hidden="true" size={15} />
    </a>
  )
}
export function date(iso: string) {
  const n = Date.parse(iso)
  if (!Number.isFinite(n) || n <= 0) return ""
  return new Date(n).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}
