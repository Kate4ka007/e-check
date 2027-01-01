import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'

const rootDir = join(import.meta.dirname, '..')
const pidFile = join(import.meta.dirname, '.worker.pid')

function flushLocalRedis(redisUrl: string): Promise<void> {
  const url = new URL(redisUrl)
  const db = url.pathname.replace('/', '') || '0'
  return new Promise((resolve, reject) => {
    const socket = createConnection(Number(url.port || 6379), url.hostname, () => {
      socket.write(`SELECT ${db}\r\nFLUSHDB\r\nQUIT\r\n`)
    })
    socket.resume()
    socket.setTimeout(3_000, () => socket.destroy(new Error('Redis flush timeout')))
    socket.on('error', reject)
    socket.on('close', () => resolve())
  })
}

export default async function globalSetup() {
  if (process.env.REDIS_URL) {
    await flushLocalRedis(process.env.REDIS_URL)
  }

  if (process.env.E2E_EXTERNAL_SERVERS === '1') {
    return
  }

  const worker = spawn('pnpm', ['dev:worker'], {
    cwd: rootDir,
    env: { ...process.env, EXTRACTOR_KIND: 'mock' },
    stdio: 'pipe',
    shell: true,
    detached: process.platform !== 'win32',
  })

  writeFileSync(pidFile, String(worker.pid))

  await new Promise((resolve) => setTimeout(resolve, 2_000))
}
