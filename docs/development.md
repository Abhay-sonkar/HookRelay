# Development
    npm ci
    copy .env.example .env       # then set ENDPOINT_ENCRYPTION_KEY
    docker compose up -d postgres
    npm run db:migrate
    npm run db:seed              # prints an API key once
    npm run db:seed:endpoint     # prints a signing secret once
    npm run dev:api
    npm run dev:worker
    npm run receiver -- SECRET 200

Dashboard: `cd dashboard`, `npm ci`, `npm run dev`, open http://localhost:5173

Checks: `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run test:failure`
