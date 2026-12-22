-- AlterTable
ALTER TABLE "CheckResult"
ADD COLUMN "schemaDiff" JSONB,
ADD COLUMN "latencyAnomaly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "schemaDrift" BOOLEAN NOT NULL DEFAULT false;
