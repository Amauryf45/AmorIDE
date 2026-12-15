// Builds AmorIDE and installs it in ~/Applications, for every day use. The
// installed app only changes when this is run again. It shares its data with
// `npm run dev`: after a change to the store, update it before opening it.

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const target = join(homedir(), 'Applications', 'AmorIDE.app')

// Replacing the app while it runs would leave it half old, half new.
const running = spawnSync('pgrep', ['-f', `${target}/Contents/MacOS/`]).status === 0
if (running) {
  console.error('AmorIDE is open from ~/Applications. Quit it, then run this again.')
  process.exit(1)
}

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
run('npm', ['run', 'build'])
// Signed for this Mac only (ad hoc), never with a developer certificate: the
// app is for me, and a certificate that expires or is revoked gets it blocked.
run('npx', ['electron-builder', '--mac', '--dir', '-c.mac.identity=null'])

const built = readdirSync('dist')
  .filter((name) => name.startsWith('mac'))
  .map((name) => join('dist', name, 'AmorIDE.app'))
  .find((path) => existsSync(path))
if (!built) {
  console.error('The build did not produce AmorIDE.app under dist/.')
  process.exit(1)
}

// The packager leaves the bundle unsealed without a certificate: seal it ad
// hoc, then check the seal covers every file.
run('codesign', ['--force', '--deep', '--sign', '-', built])
run('codesign', ['--verify', '--deep', '--strict', built])

run('mkdir', ['-p', join(homedir(), 'Applications')])
// The old one goes to the Trash, so it can still be brought back.
if (existsSync(target)) run('trash', [target])
run('ditto', [built, target])
console.log(`Installed ${target}. Open it from Finder, Spotlight or the Dock.`)
