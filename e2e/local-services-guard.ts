import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'postgres', 'redis', 'minio'])

function hostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname
  } catch {
    return null
  }
}

export function assertLocalTestServices(): void {
  const envPath = join(import.meta.dirname, '..', 'apps', 'api', '.env')
  const fileEnv = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {}

  for (const name of ['DATABASE_URL', 'REDIS_URL', 'S3_ENDPOINT']) {
    const value = process.env[name] ?? fileEnv[name]
    if (!value) {
      throw new Error(`${name} is not set. E2E tests run only against local services.`)
    }
    const host = hostnameOf(value)
    if (!host || !LOCAL_HOSTS.has(host)) {
      throw new Error(
        `${name} points to "${host ?? 'an invalid URL'}", but e2e tests run only against local services (localhost, 127.0.0.1, ::1, postgres, redis, minio).`,
      )
    }
  }
}
