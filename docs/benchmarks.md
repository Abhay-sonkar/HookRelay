# Benchmarks
Only numbers measured on my machine. Comparisons between my runs, not capacity claims.

## Environment
CPU / RAM / OS:
Node / PostgreSQL / k6 versions:
Commit SHA:
Payload size:

## Slow receiver (3 s), 5 events/s for 30 s
| DELIVERY_CONCURRENCY | Delivered per second | p95 end-to-end (s) | API p95 (ms) |
|---|---|---|---|
| 1 | | | |
| 10 | | | |

## Failure storm (receiver fails for 30 s)
| Events | Delivered | Dead-lettered | Max attempts seen |
|---|---|---|---|
| | | | |

## What I found
