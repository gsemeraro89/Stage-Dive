-- Crawler visits per 15-minute slot and bot (owner's audit, 4 Dec 2026). Written in batches with
-- crawler_hits (src/lib/crawler-hits.ts); rows older than 30 days are deleted by the same writer.
CREATE TABLE "crawler_hits_15m" (
    "bucket" TIMESTAMP(3) NOT NULL,
    "bot" TEXT NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "crawler_hits_15m_pkey" PRIMARY KEY ("bucket","bot")
);

CREATE INDEX "crawler_hits_15m_bucket_idx" ON "crawler_hits_15m"("bucket");
