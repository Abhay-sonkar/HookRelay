# Decisions

## Database constraints are the concurrency boundary
"Check, then insert" in application code races: two requests can both pass the check.
Unique constraints are enforced atomically by PostgreSQL, whatever the number of processes.
Partial indexes contain only rows that still need work, so they stay small as history grows.
