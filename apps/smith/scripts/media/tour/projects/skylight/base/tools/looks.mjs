import { copyFileSync, mkdirSync, readdirSync } from "node:fs"

const { LOOKS_DIR } = process.env
mkdirSync("looks", { recursive: true })
for (const name of readdirSync(LOOKS_DIR)) {
  copyFileSync(`${LOOKS_DIR}/${name}`, `looks/${name}`)
  console.log(`looks/${name}`)
}
