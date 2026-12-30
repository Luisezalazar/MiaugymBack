-- Superseries y circuitos (groupId) y drop sets (drops) en la rutina
ALTER TABLE "public"."RoutineExercise" ADD COLUMN "groupId" INTEGER,
ADD COLUMN "drops" INTEGER NOT NULL DEFAULT 0;

-- Bajadas de peso de cada serie hecha
ALTER TABLE "public"."ExerciseLog" ADD COLUMN "setDrops" JSONB;

-- Dia que se falto, con el motivo si lo hay
ALTER TABLE "public"."DayChange" ADD COLUMN "missed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "reason" TEXT;
