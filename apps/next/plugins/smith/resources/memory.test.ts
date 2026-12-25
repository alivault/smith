import assert from "node:assert/strict"
import test from "node:test"
import {
  availableLinux,
  availableMac,
  formatBytes,
  parts,
  processes,
} from "./memory.ts"

const list = `
    1     0   900 /sbin/launchd
   10     1  1000 node /x/dist/supervisor.js /data
   11    10  5000 node /x/dist/pi-roam.js server
   20    11  2000 node --max-old-space-size=1 /x/dist/worker.js s1
   21    20   300 git status
   22    20   700 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless
   23    22   400 /Applications/Google Chrome.app/Helpers/Renderer --type=renderer
   30    11    50 pi-env serve
   40     1    10 /x/pi-env hold /tmp/a b
   41    40    90 zsh
   50     1  8000 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  garbage line
`
test("each process is counted once, where it belongs", () => {
  const found = parts(processes(list), 11, [40, 999])
  assert.deepEqual(
    found.map(({ kind, bytes, processes }) => [kind, bytes / 1024, processes]),
    [
      ["server", 6000, 2],
      ["agents", 2000, 1],
      ["jobs", 450, 4],
      ["browsers", 1100, 2],
    ]
  )
})
test("an empty list and a loop don't break it", () => {
  assert.deepEqual(parts(processes(""), 1, []), [])
  assert.equal(parts(processes("1 2 5 a\n2 1 5 b"), 1, []).length, 2)
})
test("available memory, as each system tells it", () => {
  const mac = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               100.
Pages active:                            9000.
Pages inactive:                           200.
Pages speculative:                         10.`
  assert.equal(availableMac(mac), 310 * 16384)
  assert.equal(availableMac("nothing"), undefined)
  assert.equal(
    availableLinux("MemFree: 1 kB\nMemAvailable:   2048 kB\n"),
    2 ** 21
  )
  assert.equal(availableLinux(""), undefined)
})
test("sizes read well", () => {
  assert.equal(formatBytes(512), "512 B")
  assert.equal(formatBytes(1.5 * 1024 ** 3), "1.5 GB")
  assert.equal(formatBytes(1010 * 1024 ** 2), "1.0 GB")
  assert.equal(formatBytes(226 * 1024 ** 2), "226 MB")
})
