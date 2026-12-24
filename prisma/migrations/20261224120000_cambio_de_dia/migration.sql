-- CreateTable
CREATE TABLE "public"."DayChange" (
    "id" SERIAL NOT NULL,
    "personId" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "movedTo" TEXT,

    CONSTRAINT "DayChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DayChange_personId_date_key" ON "public"."DayChange"("personId", "date");

-- AddForeignKey
ALTER TABLE "public"."DayChange" ADD CONSTRAINT "DayChange_personId_fkey" FOREIGN KEY ("personId") REFERENCES "public"."Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
