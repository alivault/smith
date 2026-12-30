import { installSmithWebPlugin } from "./registry"
import { contextWebPlugin } from "./context"
import { gitWebPlugin } from "./git"
import { imagesWebPlugin } from "./images"
import { instructionsWebPlugin } from "./instructions"
import { jobsWebPlugin } from "./jobs"
import { scratchpadWebPlugin } from "./scratchpad"
import { subagentsWebPlugin } from "./subagents"
import { timersWebPlugin } from "./timers"
import { todoWebPlugin } from "./todo"

// Git is first: a new layout shows the first tab.
installSmithWebPlugin(gitWebPlugin)
installSmithWebPlugin(todoWebPlugin)
installSmithWebPlugin(scratchpadWebPlugin)
installSmithWebPlugin(imagesWebPlugin)
installSmithWebPlugin(timersWebPlugin)
installSmithWebPlugin(jobsWebPlugin)
installSmithWebPlugin(subagentsWebPlugin)
installSmithWebPlugin(instructionsWebPlugin)
installSmithWebPlugin(contextWebPlugin)
