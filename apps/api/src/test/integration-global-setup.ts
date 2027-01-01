import { execSync } from 'node:child_process'
import path from 'node:path'
import { applyIntegrationEnv } from './integration-env'
import { assertLocalTestServices } from './local-services-guard'

export default function setup() {
  applyIntegrationEnv()
  assertLocalTestServices(process.env)

  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.resolve(__dirname, '../..'),
    env: process.env,
    stdio: 'inherit',
  })
}
