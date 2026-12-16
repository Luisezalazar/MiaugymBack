-- AlterTable
ALTER TABLE "public"."ExerciseLog" ADD COLUMN     "unit" TEXT NOT NULL DEFAULT 'kg';

-- AlterTable
ALTER TABLE "public"."RoutineExercise" ADD COLUMN     "unit" TEXT NOT NULL DEFAULT 'kg';

