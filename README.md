# HookRelay

A webhook delivery engine. Status: Phase 1 (project skeleton and health checks). Delivery is not built yet.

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
