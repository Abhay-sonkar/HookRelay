# HookRelay

A webhook delivery engine. Status: Phase 7 (failure tests and load scripts). Previously Phase 6 (SSRF guard, endpoint and API key APIs). Not independently reviewed.. Delivery is not built yet.

## Run with Docker
    docker compose up --build
    curl.exe http://localhost:3000/health/ready

## Develop locally (PowerShell)
    npm ci
    copy .env.example .env
    docker compose up -d postgres
    npm run dev:api
    npm run dev:worker    # second terminal

## Check
    npm run typecheck
    npm test

## Database
    docker compose up -d postgres
    npm run db:migrate
    npm run db:seed
    npm run test:integration

## Send an event (PowerShell)
    curl.exe -i http://localhost:3000/api/v1/events -H "Authorization: Bearer YOUR_KEY" -H "Idempotency-Key: order-1" -H "Content-Type: application/json" --data-binary "@examples/event.json"

## Delivery demo (four terminals)
Add ENDPOINT_ENCRYPTION_KEY to .env first.

    npm run db:seed:endpoint          # copy the secret
    npm run receiver -- SECRET 200    # terminal 1
    npm run dev:api                   # terminal 2
    npm run dev:worker                # terminal 3
    # terminal 4: send an event with a NEW Idempotency-Key

## Deliveries API (same Authorization header)
    GET  /api/v1/deliveries?limit=20&cursor=ID
    GET  /api/v1/deliveries/:id/attempts
    POST /api/v1/deliveries/:id/replay

## Endpoints and keys (same Authorization header)
    POST/GET /api/v1/endpoints        GET/PATCH /api/v1/endpoints/:id
    POST/GET /api/v1/api-keys         DELETE /api/v1/api-keys/:id
See docs/threat-model.md for what the SSRF guard does and does not cover.
