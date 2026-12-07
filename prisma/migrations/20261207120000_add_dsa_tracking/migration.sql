-- CreateEnum
CREATE TYPE "LeetCodeSyncStatus" AS ENUM ('idle', 'syncing', 'synced', 'error', 'expired');

-- CreateTable
CREATE TABLE "LeetCodeAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "isPremium" BOOLEAN NOT NULL DEFAULT false,
    "encryptedSession" TEXT,
    "encryptedCsrf" TEXT,
    "encryptedCfClearance" TEXT,
    "syncStatus" "LeetCodeSyncStatus" NOT NULL DEFAULT 'idle',
    "lastError" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "profileJson" JSONB,
    "tagStatsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeetCodeAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaProblem" (
    "id" TEXT NOT NULL,
    "titleSlug" TEXT NOT NULL,
    "frontendId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "difficulty" TEXT NOT NULL,
    "topicTags" JSONB NOT NULL DEFAULT '[]',
    "isPaidOnly" BOOLEAN NOT NULL DEFAULT false,
    "acRate" DOUBLE PRECISION,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DsaProblem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaUserProblem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SOLVED',
    "solvedAt" TIMESTAMP(3),
    "lastAttemptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DsaUserProblem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaCompanyProblem" (
    "id" TEXT NOT NULL,
    "companySlug" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'seed',

    CONSTRAINT "DsaCompanyProblem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaPlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "targetCompany" TEXT,
    "totalProblems" INTEGER NOT NULL DEFAULT 0,
    "weeks" INTEGER NOT NULL DEFAULT 4,
    "hoursPerWeek" INTEGER NOT NULL DEFAULT 8,
    "difficultyMix" JSONB,
    "focusTags" JSONB,
    "countRationale" TEXT,
    "planRationale" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DsaPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaRecommendation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT,
    "sessionId" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'new',
    "reason" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "estimatedMinutes" INTEGER,
    "companyTags" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DsaRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "recommendationId" TEXT,
    "rating" TEXT NOT NULL,
    "minutes" INTEGER,
    "confidence" INTEGER,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DsaAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DsaReview" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "intervalDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "easeFactor" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "repetitions" INTEGER NOT NULL DEFAULT 0,
    "lapses" INTEGER NOT NULL DEFAULT 0,
    "lastRating" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DsaReview_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "SearchResult" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'JOB';
ALTER TABLE "SearchResult" ADD COLUMN "dsaProblemSlug" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "LeetCodeAccount_userId_key" ON "LeetCodeAccount"("userId");

-- CreateIndex
CREATE INDEX "LeetCodeAccount_syncStatus_idx" ON "LeetCodeAccount"("syncStatus");

-- CreateIndex
CREATE UNIQUE INDEX "DsaProblem_titleSlug_key" ON "DsaProblem"("titleSlug");

-- CreateIndex
CREATE INDEX "DsaProblem_difficulty_idx" ON "DsaProblem"("difficulty");

-- CreateIndex
CREATE UNIQUE INDEX "DsaUserProblem_userId_problemId_key" ON "DsaUserProblem"("userId", "problemId");

-- CreateIndex
CREATE INDEX "DsaUserProblem_userId_status_idx" ON "DsaUserProblem"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DsaCompanyProblem_companySlug_problemId_key" ON "DsaCompanyProblem"("companySlug", "problemId");

-- CreateIndex
CREATE INDEX "DsaCompanyProblem_companySlug_idx" ON "DsaCompanyProblem"("companySlug");

-- CreateIndex
CREATE UNIQUE INDEX "DsaPlan_sessionId_key" ON "DsaPlan"("sessionId");

-- CreateIndex
CREATE INDEX "DsaPlan_userId_createdAt_idx" ON "DsaPlan"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DsaRecommendation_sessionId_problemId_key" ON "DsaRecommendation"("sessionId", "problemId");

-- CreateIndex
CREATE INDEX "DsaRecommendation_userId_status_idx" ON "DsaRecommendation"("userId", "status");

-- CreateIndex
CREATE INDEX "DsaAttempt_userId_createdAt_idx" ON "DsaAttempt"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DsaReview_userId_problemId_key" ON "DsaReview"("userId", "problemId");

-- CreateIndex
CREATE INDEX "DsaReview_userId_dueAt_idx" ON "DsaReview"("userId", "dueAt");

-- AddForeignKey
ALTER TABLE "LeetCodeAccount" ADD CONSTRAINT "LeetCodeAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaUserProblem" ADD CONSTRAINT "DsaUserProblem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaUserProblem" ADD CONSTRAINT "DsaUserProblem_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "DsaProblem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaCompanyProblem" ADD CONSTRAINT "DsaCompanyProblem_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "DsaProblem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaPlan" ADD CONSTRAINT "DsaPlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaRecommendation" ADD CONSTRAINT "DsaRecommendation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaRecommendation" ADD CONSTRAINT "DsaRecommendation_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DsaPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaRecommendation" ADD CONSTRAINT "DsaRecommendation_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "DsaProblem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaAttempt" ADD CONSTRAINT "DsaAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaAttempt" ADD CONSTRAINT "DsaAttempt_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "DsaProblem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaReview" ADD CONSTRAINT "DsaReview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DsaReview" ADD CONSTRAINT "DsaReview_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "DsaProblem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
