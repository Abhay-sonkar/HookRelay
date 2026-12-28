# HookRelay

A webhook delivery engine. Status: Phase 3 (event ingestion). Delivery is not built yet.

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
