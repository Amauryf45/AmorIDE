// node-pty starts each terminal through a small helper program it ships next to
// its native module. Its own install script makes that helper executable, but
// npm here only runs install scripts that were approved, and node-pty's are not
// needed otherwise: its prebuilt module loads as it is. This does that one step.

import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join('node_modules', 'node-pty')
const helpers = [
  ...(existsSync(join(root, 'prebuilds'))
    ? readdirSync(join(root, 'prebuilds')).map((dir) =>
        join(root, 'prebuilds', dir, 'spawn-helper')
      )
    : []),
  join(root, 'build', 'Release', 'spawn-helper')
].filter((path) => existsSync(path))

for (const helper of helpers) chmodSync(helper, 0o755)
console.log(`node-pty: ${helpers.length} helper(s) made executable.`)
