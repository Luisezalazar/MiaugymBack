-- AlterTable
ALTER TABLE "public"."Person" ADD COLUMN     "experience" TEXT,
ADD COLUMN     "fitnessGoal" TEXT,
ADD COLUMN     "onboardedAt" TIMESTAMP(3),
ADD COLUMN     "trainingDays" INTEGER,
ADD COLUMN     "trainingWeekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
