-- MoveData
INSERT INTO "AdvancedBudget" ("id", "userId", "name", "scope", "period", "limitMinor", "currency", "rollover", "warningPercent", "categorySlugs", "storeName", "storeExact", "createdAt", "updatedAt")
SELECT gen_random_uuid(), "userId", '', 'CATEGORIES', 'MONTH', "limitMinor", "currency", false, 80, ARRAY["slug"], NULL, false, "createdAt", "updatedAt"
FROM "CategoryBudget";

-- DropForeignKey
ALTER TABLE "CategoryBudget" DROP CONSTRAINT "CategoryBudget_userId_fkey";

-- DropTable
DROP TABLE "CategoryBudget";

