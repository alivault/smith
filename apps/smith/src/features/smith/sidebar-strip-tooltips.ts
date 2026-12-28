import { createTooltipGroup } from "@/components/ui/tooltip"

/**
 * The one tooltip of the icon strip. The buttons come from the window and,
 * through slots, from the shown shell, so a context cannot connect them.
 */
export const stripTooltips = createTooltipGroup()
