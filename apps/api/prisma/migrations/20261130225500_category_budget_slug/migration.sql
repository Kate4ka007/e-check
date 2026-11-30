-- AlterTable
ALTER TABLE "CategoryBudget" ADD COLUMN "slug" TEXT;

UPDATE "CategoryBudget" AS budget
SET "slug" = category."slug"
FROM "Category" AS category
WHERE category."id" = budget."categoryId";

DELETE FROM "CategoryBudget" WHERE "slug" IS NULL;

ALTER TABLE "CategoryBudget" ALTER COLUMN "slug" SET NOT NULL;

-- DropForeignKey
ALTER TABLE "CategoryBudget" DROP CONSTRAINT "CategoryBudget_categoryId_fkey";

-- DropIndex
DROP INDEX "CategoryBudget_categoryId_idx";

-- DropIndex
DROP INDEX "CategoryBudget_userId_categoryId_key";

-- AlterTable
ALTER TABLE "CategoryBudget" DROP COLUMN "categoryId";

-- CreateIndex
CREATE UNIQUE INDEX "CategoryBudget_userId_slug_key" ON "CategoryBudget"("userId", "slug");
