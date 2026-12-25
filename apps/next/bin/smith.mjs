#!/usr/bin/env node
import { launch } from "../lib/launcher.mjs"

try {
  await launch(process.argv.slice(2))
} catch (error) {
  console.error(`smith-next: ${error.message}`)
  process.exitCode = 1
}
