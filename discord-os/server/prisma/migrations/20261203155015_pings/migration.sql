-- AlterTable
ALTER TABLE "Election" ADD COLUMN     "ping" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Feed" ADD COLUMN     "ping" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Giveaway" ADD COLUMN     "ping" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Poll" ADD COLUMN     "ping" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Resolution" ADD COLUMN     "ping" JSONB NOT NULL DEFAULT '{}';
