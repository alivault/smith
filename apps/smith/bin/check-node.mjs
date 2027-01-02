const REQUIRED_NODE = 26

if (Number.parseInt(process.versions.node, 10) < REQUIRED_NODE) {
  console.error(
    `Smith needs Node.js ${REQUIRED_NODE} or later. This is ${process.version}. Install Node.js ${REQUIRED_NODE} first, then try again.`
  )
  process.exit(1)
}
