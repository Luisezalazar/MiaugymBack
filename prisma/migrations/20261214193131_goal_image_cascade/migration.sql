-- DropForeignKey
ALTER TABLE "public"."GoalImage" DROP CONSTRAINT "GoalImage_goalId_fkey";

-- AddForeignKey
ALTER TABLE "public"."GoalImage" ADD CONSTRAINT "GoalImage_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "public"."Goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

