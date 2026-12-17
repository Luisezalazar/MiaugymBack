-- AlterTable
ALTER TABLE "public"."ExerciseLog" ADD COLUMN     "setReps" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "public"."Goal" ADD COLUMN     "weightKg" DOUBLE PRECISION,
ALTER COLUMN "objective" SET DEFAULT '';

-- AlterTable
ALTER TABLE "public"."Person" ADD COLUMN     "targetWeight" DOUBLE PRECISION;

/*
  Datos existentes. Nada se borra: `weight` y `objective` quedan como estaban.

  1) weightKg: el primer numero del texto ("78,5" -> 78.5, "80 kg" -> 80).
     Si el texto no tiene ningun numero queda NULL y solo no aparece en el
     grafico.
*/
UPDATE "public"."Goal"
SET "weightKg" = CAST(substring(replace("weight", ',', '.') FROM '[0-9]+(?:\.[0-9]+)?') AS DOUBLE PRECISION)
WHERE substring(replace("weight", ',', '.') FROM '[0-9]+') IS NOT NULL;

/*
  2) targetWeight: el objetivo del registro mas reciente de cada persona,
     solo si es un numero ("75", "75 kg"). Un objetivo escrito como texto
     ("definir") no se adivina: queda sin meta y se fija desde la app.
*/
UPDATE "public"."Person" AS p
SET "targetWeight" = sub.val
FROM (
  SELECT DISTINCT ON ("personId")
    "personId",
    CASE WHEN replace("objective", ',', '.') ~ '^\s*[0-9]+(?:\.[0-9]+)?\s*(kg|kgs|kilos)?\s*$'
         THEN CAST(substring(replace("objective", ',', '.') FROM '[0-9]+(?:\.[0-9]+)?') AS DOUBLE PRECISION)
    END AS val
  FROM "public"."Goal"
  ORDER BY "personId", "date" DESC, "id" DESC
) AS sub
WHERE p."id" = sub."personId" AND sub.val IS NOT NULL;
