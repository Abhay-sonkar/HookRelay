# Failure tests (npm run test:failure)
- Worker killed mid-request: lease expires, another worker resends. The receiver gets a duplicate.
- Two workers, 50 events, no failures: 50 requests, no duplicates.
- SIGTERM mid-request: request finishes, exit code 0. Skipped on Windows.
