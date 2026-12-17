/*
  "Cable Kickback" y "Banded Kickback" son patadas de GLUTEO (su musculo es
  Glutes), pero estaban traducidas como "Patada de triceps": al buscar
  "triceps polea" aparecian entre los de triceps con la etiqueta Gluteos.
  Solo cambia el nombre en español; las rutinas ya armadas conservan el
  nombre con el que se guardaron.
*/
UPDATE "public"."Exercise" SET "nameEs" = 'Patada de glúteo en polea'
WHERE "slug" = 'cable-kickback' AND "nameEs" = 'Patada de tríceps en polea';

UPDATE "public"."Exercise" SET "nameEs" = 'Patada de glúteo con banda'
WHERE "slug" = 'banded-kickback' AND "nameEs" = 'Patada de tríceps con banda';
