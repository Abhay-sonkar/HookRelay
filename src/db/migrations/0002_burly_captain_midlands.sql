DROP INDEX "deliveries_lease_idx";--> statement-breakpoint
DROP INDEX "deliveries_due_idx";--> statement-breakpoint
CREATE INDEX "deliveries_due_idx" ON "deliveries" USING btree ("next_attempt_at") WHERE "deliveries"."status" IN ('queued','retry_scheduled','processing');--> statement-breakpoint
UPDATE "deliveries" SET "next_attempt_at" = "locked_until" WHERE "status" = 'processing';
