-- CreateEnum
CREATE TYPE "AdvancedBudgetScope" AS ENUM ('CATEGORIES', 'TOTAL', 'STORE');

-- CreateEnum
CREATE TYPE "AdvancedBudgetPeriod" AS ENUM ('WEEK', 'MONTH', 'QUARTER', 'YEAR');

-- CreateTable
CREATE TABLE "AdvancedBudget" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "AdvancedBudgetScope" NOT NULL,
    "period" "AdvancedBudgetPeriod" NOT NULL,
    "limitMinor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "rollover" BOOLEAN NOT NULL DEFAULT false,
    "warningPercent" INTEGER NOT NULL DEFAULT 80,
    "categorySlugs" TEXT[],
    "storeName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdvancedBudget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdvancedBudget_userId_idx" ON "AdvancedBudget"("userId");

-- AddForeignKey
ALTER TABLE "AdvancedBudget" ADD CONSTRAINT "AdvancedBudget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

