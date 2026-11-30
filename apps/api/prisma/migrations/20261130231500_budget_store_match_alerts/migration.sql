-- CreateEnum
CREATE TYPE "BudgetAlertLevel" AS ENUM ('WARNING', 'OVER');

-- AlterTable
ALTER TABLE "AdvancedBudget" ADD COLUMN     "storeExact" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AdvancedBudgetAlert" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "periodFrom" DATE NOT NULL,
    "level" "BudgetAlertLevel" NOT NULL,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdvancedBudgetAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdvancedBudgetAlert_userId_idx" ON "AdvancedBudgetAlert"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AdvancedBudgetAlert_budgetId_periodFrom_level_key" ON "AdvancedBudgetAlert"("budgetId", "periodFrom", "level");

-- AddForeignKey
ALTER TABLE "AdvancedBudgetAlert" ADD CONSTRAINT "AdvancedBudgetAlert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvancedBudgetAlert" ADD CONSTRAINT "AdvancedBudgetAlert_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "AdvancedBudget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

