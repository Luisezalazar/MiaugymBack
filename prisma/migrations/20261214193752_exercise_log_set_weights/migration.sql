-- AlterTable
ALTER TABLE "public"."ExerciseLog" ADD COLUMN     "setWeights" TEXT[] DEFAULT ARRAY[]::TEXT[];

