/**
 * Удаляет все чеки из dev-базы и их файлы из S3/MinIO.
 *
 *   pnpm --filter @receipt-tracker/api clear:receipts
 */
import { PrismaClient } from '../generated/prisma'
import { loadEnv } from '../config/env.schema'
import { StorageService } from '../storage/storage.service'

async function main() {
  const env = loadEnv()
  const dbHost = URL.canParse(env.DATABASE_URL) ? new URL(env.DATABASE_URL).hostname : ''
  const localHosts = ['localhost', '127.0.0.1', '[::1]', 'postgres', 'postgres-test']
  if (env.NODE_ENV === 'production' || !localHosts.includes(dbHost)) {
    console.error(
      'Очистка чеков запрещена при NODE_ENV=production и разрешена только для локальной базы ' +
        `(${localHosts.join(', ')}).`,
    )
    process.exit(1)
  }

  const prisma = new PrismaClient()
  const storage = new StorageService(env)

  const receipts = await prisma.receipt.findMany({
    select: { id: true, imageKey: true, thumbnailKey: true },
  })

  if (receipts.length === 0) {
    console.log('Чеков в базе нет.')
    await prisma.$disconnect()
    return
  }

  for (const receipt of receipts) {
    if (receipt.imageKey) {
      await storage.deleteObject(receipt.imageKey).catch(() => undefined)
    }
    if (receipt.thumbnailKey) {
      await storage.deleteObject(receipt.thumbnailKey).catch(() => undefined)
    }
  }

  const deleted = await prisma.receipt.deleteMany()
  console.log(`Удалено чеков: ${deleted.count}`)

  await prisma.$disconnect()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
