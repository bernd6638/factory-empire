-- CreateEnum
CREATE TYPE "ElectionStatus" AS ENUM ('NOMINATION', 'VOTING', 'ENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ResolutionStatus" AS ENUM ('OPEN', 'ENDED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Election" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "roleId" TEXT,
    "seats" INTEGER NOT NULL DEFAULT 3,
    "votesPerVoter" INTEGER NOT NULL DEFAULT 1,
    "status" "ElectionStatus" NOT NULL DEFAULT 'NOMINATION',
    "nominationEndsAt" TIMESTAMP(3) NOT NULL,
    "votingEndsAt" TIMESTAMP(3) NOT NULL,
    "voterRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "candidateRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "minMemberDays" INTEGER NOT NULL DEFAULT 0,
    "replaceRole" BOOLEAN NOT NULL DEFAULT true,
    "termDays" INTEGER,
    "termEndsAt" TIMESTAMP(3),
    "termProcessed" BOOLEAN NOT NULL DEFAULT false,
    "repeatDays" INTEGER,
    "winners" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "results" JSONB NOT NULL DEFAULT '[]',
    "turnout" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Election_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ElectionCandidate" (
    "electionId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "statement" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ElectionCandidate_pkey" PRIMARY KEY ("electionId","userId")
);

-- CreateTable
CREATE TABLE "ElectionVote" (
    "electionId" INTEGER NOT NULL,
    "voterHash" TEXT NOT NULL,
    "candidateIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ElectionVote_pkey" PRIMARY KEY ("electionId","voterHash")
);

-- CreateTable
CREATE TABLE "Resolution" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "voterRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "majority" TEXT NOT NULL DEFAULT 'simple',
    "quorum" INTEGER NOT NULL DEFAULT 0,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" "ResolutionStatus" NOT NULL DEFAULT 'OPEN',
    "yes" INTEGER NOT NULL DEFAULT 0,
    "no" INTEGER NOT NULL DEFAULT 0,
    "abstain" INTEGER NOT NULL DEFAULT 0,
    "passed" BOOLEAN,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Resolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResolutionVote" (
    "resolutionId" INTEGER NOT NULL,
    "voterHash" TEXT NOT NULL,
    "choice" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResolutionVote_pkey" PRIMARY KEY ("resolutionId","voterHash")
);

-- CreateTable
CREATE TABLE "RolePanel" (
    "id" SERIAL NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT NOT NULL DEFAULT '#5865ff',
    "style" TEXT NOT NULL DEFAULT 'buttons',
    "behavior" TEXT NOT NULL DEFAULT 'toggle',
    "roles" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RolePanel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StarboardEntry" (
    "messageId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "starboardMessageId" TEXT,
    "stars" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StarboardEntry_pkey" PRIMARY KEY ("messageId")
);

-- CreateIndex
CREATE INDEX "Election_guildId_status_idx" ON "Election"("guildId", "status");

-- CreateIndex
CREATE INDEX "Election_status_nominationEndsAt_idx" ON "Election"("status", "nominationEndsAt");

-- CreateIndex
CREATE INDEX "Election_status_votingEndsAt_idx" ON "Election"("status", "votingEndsAt");

-- CreateIndex
CREATE INDEX "Resolution_guildId_status_idx" ON "Resolution"("guildId", "status");

-- CreateIndex
CREATE INDEX "Resolution_status_endsAt_idx" ON "Resolution"("status", "endsAt");

-- CreateIndex
CREATE INDEX "RolePanel_guildId_idx" ON "RolePanel"("guildId");

-- CreateIndex
CREATE INDEX "StarboardEntry_guildId_stars_idx" ON "StarboardEntry"("guildId", "stars");

-- AddForeignKey
ALTER TABLE "ElectionCandidate" ADD CONSTRAINT "ElectionCandidate_electionId_fkey" FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ElectionVote" ADD CONSTRAINT "ElectionVote_electionId_fkey" FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResolutionVote" ADD CONSTRAINT "ResolutionVote_resolutionId_fkey" FOREIGN KEY ("resolutionId") REFERENCES "Resolution"("id") ON DELETE CASCADE ON UPDATE CASCADE;
