import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
} from "lucide-react"

import { Spinner } from "@/components/ui/spinner"
import { appliedThemeClassColorMode } from "@/lib/smith"

function sonnerThemeFromAppliedTheme(theme?: string): ToasterProps["theme"] {
  if (theme === "system") return "system"

  return appliedThemeClassColorMode(theme) ?? "system"
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={sonnerThemeFromAppliedTheme(theme)}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Spinner size="md" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--success-bg":
            "color-mix(in oklab, var(--success) 14%, var(--popover))",
          "--success-border":
            "color-mix(in oklab, var(--success) 35%, var(--border))",
          "--success-text": "var(--success)",
          "--info-bg":
            "color-mix(in oklab, var(--primary) 14%, var(--popover))",
          "--info-border":
            "color-mix(in oklab, var(--primary) 35%, var(--border))",
          "--info-text": "var(--primary)",
          "--warning-bg":
            "color-mix(in oklab, var(--warning) 14%, var(--popover))",
          "--warning-border":
            "color-mix(in oklab, var(--warning) 35%, var(--border))",
          "--warning-text": "var(--warning)",
          "--error-bg":
            "color-mix(in oklab, var(--danger) 14%, var(--popover))",
          "--error-border":
            "color-mix(in oklab, var(--danger) 35%, var(--border))",
          "--error-text": "var(--danger)",
          "--border-radius": "var(--radius-lg)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          // A closed toast stays for 200 ms, invisible and twice as high.
          // It must be below the others, else it covers the close button of
          // the toast that moves to its place. It still takes the pointer
          // where no other toast is, so the open stack does not fold.
          toast: "cn-toast data-[removed=true]:z-0!",
          // Above an action that covers the whole toast (`absolute inset-0
          // z-10` of the "Agent finished" toast), which would take the
          // clicks on the part of the button that is over the toast.
          closeButton: "z-20!",
          // The shape of our small Button. Sonner draws the action button in
          // the inverse of the toast text, so it is light in dark mode. A
          // tint of the toast's own color fits both themes and every toast
          // type; a toast with PRIMARY_ACTION_TOAST has a primary button.
          actionButton:
            "!h-7 !rounded-[min(var(--radius-md),calc(12px*var(--corner-scale,1)))] !bg-current/15 !px-2.5 !text-[0.8rem] !font-medium !text-current !transition-all not-in-[.toast-primary-action]:hover:!bg-current/25 focus-visible:!ring-3 focus-visible:!ring-ring/50 in-[.toast-primary-action]:!bg-primary in-[.toast-primary-action]:hover:!bg-primary/80 in-[.toast-primary-action]:!text-primary-foreground",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
