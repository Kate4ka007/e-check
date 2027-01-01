const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'postgres', 'redis', 'minio'])

function hostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname
  } catch {
    return null
  }
}

export function assertLocalTestServices(env: Record<string, string | undefined>): void {
  for (const name of ['DATABASE_URL', 'REDIS_URL', 'S3_ENDPOINT']) {
    const value = env[name]
    if (!value) {
      throw new Error(`${name} is not set. Tests run only against local services.`)
    }
    const host = hostnameOf(value)
    if (!host || !LOCAL_HOSTS.has(host)) {
      throw new Error(
        `${name} points to "${host ?? 'an invalid URL'}", but tests run only against local services (localhost, 127.0.0.1, ::1, postgres, redis, minio).`,
      )
    }
  }
}
