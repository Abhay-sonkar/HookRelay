\echo 'Backlog by status'
SELECT status, count(*) FROM deliveries GROUP BY status;

\echo 'Delivery throughput (successes per second)'
SELECT count(*) AS delivered,
       round((count(*) / nullif(extract(epoch FROM max(finished_at) - min(started_at)), 0))::numeric, 2) AS per_second
FROM delivery_attempts WHERE outcome = 'success';

\echo 'End-to-end latency in seconds: accepted to delivered'
SELECT percentile_cont(ARRAY[0.5, 0.95, 0.99]) WITHIN GROUP
       (ORDER BY extract(epoch FROM a.finished_at - e.received_at)) AS p50_p95_p99
FROM delivery_attempts a
JOIN deliveries d ON d.id = a.delivery_id
JOIN events e ON e.id = d.event_id
WHERE a.outcome = 'success';

\echo 'Attempts needed per delivery'
SELECT attempts_count, count(*) FROM deliveries GROUP BY 1 ORDER BY 1;

\echo 'Plan of the claim query (locks are rolled back)'
BEGIN;
EXPLAIN ANALYZE
SELECT * FROM deliveries
WHERE status IN ('queued','retry_scheduled','processing') AND next_attempt_at <= now()
  AND EXISTS (SELECT 1 FROM endpoints WHERE endpoints.id = deliveries.endpoint_id AND endpoints.status = 'active')
ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED;
ROLLBACK;
