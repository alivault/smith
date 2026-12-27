import { installSmithWebPlugin } from "./registry"
import { scratchpadWebPlugin } from "./scratchpad"
import { timersWebPlugin } from "./timers"
import { todoWebPlugin } from "./todo"

installSmithWebPlugin(todoWebPlugin)
installSmithWebPlugin(scratchpadWebPlugin)
installSmithWebPlugin(timersWebPlugin)
