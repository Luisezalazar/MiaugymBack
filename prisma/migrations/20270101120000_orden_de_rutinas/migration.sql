-- Orden en que se entrenan las rutinas. Todas en 0: siguen por fecha de creacion
ALTER TABLE "public"."Routine" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

-- Rutina marcada a mano como la que toca
ALTER TABLE "public"."Person" ADD COLUMN "nextRoutineId" INTEGER;
