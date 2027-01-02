import { installSmithWebPlugin } from "./registry"
import { contextWebPlugin } from "./context"
import { gitWebPlugin } from "./git"
import { imagesWebPlugin } from "./images"
import { jobsWebPlugin } from "./jobs"
import { projectWebPlugin } from "./project"
import { scratchpadWebPlugin } from "./scratchpad"
import { subagentsWebPlugin } from "./subagents"
import { timersWebPlugin } from "./timers"
import { todoWebPlugin } from "./todo"

installSmithWebPlugin(projectWebPlugin)
installSmithWebPlugin(gitWebPlugin)
installSmithWebPlugin(todoWebPlugin)
installSmithWebPlugin(scratchpadWebPlugin)
installSmithWebPlugin(imagesWebPlugin)
installSmithWebPlugin(timersWebPlugin)
installSmithWebPlugin(jobsWebPlugin)
installSmithWebPlugin(subagentsWebPlugin)
installSmithWebPlugin(contextWebPlugin)
