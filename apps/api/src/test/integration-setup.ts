import { applyIntegrationEnv } from './integration-env'
import { assertLocalTestServices } from './local-services-guard'

applyIntegrationEnv()
assertLocalTestServices(process.env)

const fetchExternal = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input)
  if (new URL(url).hostname === 'api.pwnedpasswords.com') {
    return Promise.resolve(new Response(''))
  }
  return fetchExternal(input, init)
}
