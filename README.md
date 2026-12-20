# ROOPANTAR — Node API

Backend-only deployment source for the MorphOS hackathon application. The existing private frontend is hosted separately. For the Node API use Node 24+, npm ci, npm run build:api, npm run start:api. Dockerfile is available for container deployment.

For deployment configuration and database safety, see docs-atlas.md. Never commit a real MongoDB URI or credentials. Set production variables on the host; use /api/ready as the readiness check.

Test: npm run test:api; npm run test:db with an isolated compatible local mongod binary. Application data routes are intentionally closed until authentication is implemented.
