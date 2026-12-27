import { installSmithWebPlugin } from "./registry"
import { instructionsWebPlugin } from "./instructions"
import { jobsWebPlugin } from "./jobs"
import { scratchpadWebPlugin } from "./scratchpad"
import { subagentsWebPlugin } from "./subagents"
import { timersWebPlugin } from "./timers"
import { todoWebPlugin } from "./todo"

installSmithWebPlugin(todoWebPlugin)
installSmithWebPlugin(scratchpadWebPlugin)
installSmithWebPlugin(timersWebPlugin)
installSmithWebPlugin(jobsWebPlugin)
installSmithWebPlugin(subagentsWebPlugin)
installSmithWebPlugin(instructionsWebPlugin)
