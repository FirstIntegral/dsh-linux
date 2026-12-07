import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const watch = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'parent-watch.mjs')).href

// Stands in for `dsh web`: a long-lived leader with one worker in its group.
// Prints the worker pid and whether the marker leaked into its own environment.
const leader = `
  const { spawn } = require('node:child_process')
  const worker = spawn('sleep', ['30'], { stdio: 'ignore' })
  console.log(JSON.stringify({ worker: worker.pid, marker: process.env.DSH_LINUX_PARENT_WATCH ?? null }))
  setInterval(() => {}, 1000)
`

function start(env) {
  const child = spawn(process.execPath, ['--import', watch, '-e', leader], {
    detached: true,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, ...env },
  })
  const first = new Promise((resolve, reject) => {
    let buf = ''
    child.stdout.on('data', (chunk) => {
      buf += chunk
      const nl = buf.indexOf('\n')
      if (nl !== -1) resolve(JSON.parse(buf.slice(0, nl)))
    })
    child.once('error', reject)
  })
  return { child, first }
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function gone(pid, ms = 3000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (!alive(pid)) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return !alive(pid)
}

function killGroup(pid) {
  try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ }
}

test('stdin closing stops the leader and its group', async () => {
  const { child, first } = start({ DSH_LINUX_PARENT_WATCH: '1' })
  try {
    const info = await first
    assert.equal(info.marker, null, 'marker is removed before the server code runs')
    const exited = once(child, 'exit')
    child.stdin.end()
    const [code, signal] = await exited
    assert.equal(code, null)
    assert.equal(signal, 'SIGTERM')
    assert.ok(await gone(info.worker), 'worker in the same group is stopped')
  } finally {
    killGroup(child.pid)
  }
})

test('without the marker, stdin closing changes nothing', async () => {
  const { child, first } = start({ DSH_LINUX_PARENT_WATCH: '' })
  try {
    const info = await first
    child.stdin.end()
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(child.exitCode, null)
    assert.equal(child.signalCode, null)
    assert.ok(alive(info.worker))
  } finally {
    killGroup(child.pid)
  }
})
