import { config } from 'zod'

if (import.meta.client) {
  config({ jitless: true })
}
