import { ExternalLinkIcon } from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * Opens the Tailscale page that approves an SSH connection (Tailscale SSH
 * in check mode), in a new tab. The waiting connection continues after
 * the approval.
 */
export function ApproveInTailscaleButton({
  url,
  size = "sm",
  variant = "default",
  className,
}: {
  url: string
  size?: "xs" | "sm" | "default"
  variant?: "default" | "outline"
  className?: string
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={cn(buttonVariants({ size, variant }), className)}
    >
      <ExternalLinkIcon />
      Approve in Tailscale
    </a>
  )
}
