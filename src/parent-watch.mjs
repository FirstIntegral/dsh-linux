// Preloaded into the `dsh web` child with `node --import` (see boot() in main.mjs).
//
// The child runs detached, in its own process group, so Electron can stop it and
// its workers with one signal. The cost: when Electron dies without running its
// quit path, nothing stops the group. Ctrl-C does that. It reaches Electron twice
// (once from the terminal, once forwarded by the npm `electron` wrapper), and
// Chromium dies on the second signal. A crash or SIGKILL does it too.
//
// Electron holds the write end of this process's stdin and never writes to it.
// However Electron goes away, the kernel closes that end and stdin reads EOF.
// Then this process signals its own group, exactly as stopChild() would have.
//
// The marker is read once and removed, so a Node process that dsh spawns with
// this preload and an inherited environment does not watch its own stdin.

const MARKER = 'DSH_LINUX_PARENT_WATCH'
const KILL_AFTER_MS = 6_000

if (process.env[MARKER] === '1') {
  delete process.env[MARKER]
  let gone = false
  const parentGone = () => {
    if (gone) return
    gone = true
    signalGroup('SIGTERM')
    // Unref: a clean shutdown exits before this fires. A hung one does not.
    setTimeout(() => signalGroup('SIGKILL'), KILL_AFTER_MS).unref()
  }
  process.stdin.on('end', parentGone)
  process.stdin.on('close', parentGone)
  process.stdin.on('error', parentGone)
  process.stdin.resume()
  // Watching must not keep the server alive on its own.
  process.stdin.unref()
}

/** @param {NodeJS.Signals} signal */
function signalGroup(signal) {
  try {
    // detached: true made this process the group leader, so its pid is the group id.
    process.kill(-process.pid, signal)
  } catch {
    try { process.kill(process.pid, signal) } catch { /* already gone */ }
  }
}
