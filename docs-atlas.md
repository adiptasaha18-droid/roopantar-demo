# ROOPANTAR — MongoDB Atlas setup (Feature 2)

The MongoDB persistence layer uses Mongoose in the Node/Express API. It has been exercised against an isolated real MongoDB replica set; the owner-private hosted Site has not been connected to an Atlas cluster yet.

## Configure Atlas

1. In MongoDB Atlas create/select a project and a database cluster. A hosted replica set is needed for the transaction-backed document write and cascade-delete operations.
2. Create a database-specific application user with read/write access to `roopantar` only. Do not use your Atlas account password or a broad administrative database user.
3. Allow the eventual Node API host's outbound address (or your development machine's IP) in Atlas network access. Do not expose the cluster to the entire Internet by default.
4. From Atlas's connection dialog choose the driver's connection string. Keep the URI private, substituting the database user credentials locally. Copy `apps/api/.env.example` to `apps/api/.env` (gitignored) and set:

```dotenv
MONGODB_URI=mongodb+srv://<database-user>:<url-encoded-password>@<cluster-host>/
MONGODB_DB=roopantar
```

Do not paste the real URI into chat, a frontend file, a screenshot, or the Git repository. For a hosted Node service, use that service's secret/environment-variable manager.

5. Start the Express API with `npm run dev:api`. On startup it creates declared indexes and executes a MongoDB ping. `GET http://127.0.0.1:4000/api/health` reports `data.dependencies.database: "connected"` only if connection and ping succeeded. If unavailable, check Atlas permissions, allowed networks, the private URI, and database name. The server deliberately does not log credentials or driver error payloads.
6. Run `npm run dev` in a separate terminal; Settings → Backend connection checks the local API.

## Hosted deployment boundary

The ChatGPT Site runs a Worker, which serves the existing UI and read-only health adapter, not a persistent Node/Mongoose process. MongoDB Atlas must be connected from a separate Node-capable server that supports the database network connection. The real Node deployment must be configured with Atlas secrets and explicit allowed web origin. Authentication and the secure UI/API integration are separate next milestones. The private Site's Database status correctly remains "Not connected" until that deployment is connected; it is not using a substitute database.

## Collections and safety

- `users`: normalized unique email, hidden password-hash field; authentication itself is not implemented.
- `sessions`: unique hashed token, owner, scope, expiry and revocation (no issued sessions yet).
- `applications`: consented scholarship draft, owner, snapshot, evidence candidates, mappings, findings, workflow status and revision. Internal repository reads/writes are owner-scoped and mutations perform compare-and-swap; rescan or evidence change invalidates previous review state.
- `documents`: metadata, source extraction, digest, MIME/size and expiry. No binary document data. Metadata creation and parent revision update occur in one transaction.
- `receipts`: immutable preparation/submission metadata and hashes, with reference required for submitted simulation kind. Receipt generation will be implemented after workflow authentication.
- Test retention defaults: application drafts 7 days, document metadata at most 24 hours (and no later than the parent application); sessions and receipt metadata carry explicit expiry dates. TTL indexes expire records asynchronously. Repository reads exclude already-expired records. Transactional application deletion cascades associated documents/receipts.

No application CRUD or database-writing HTTP routes are exposed yet, because authenticated owner identity must be established first. Do not store real applicant information in the demo.

## Reproduce isolated database tests

```sh
npm install
npm run test:api
# Official compatible local mongod installed, or specify the path:
MONGOD_BINARY=/path/to/mongod npm run test:db
npm run build:api
npm run build
npm run test:hosted
```

The integration harness starts its own local, temporary replica set on an ephemeral port, tests synthetic data, shuts the process down and deletes only its temporary directory. It does not connect to `MONGODB_URI` or to any external Atlas database.

## External Node deployment

The Atlas database `roopantar` and its five empty collections were provisioned via the Atlas connector on the existing free cluster. This is separate from the application's authenticated wire-protocol connection; no secret was copied into source. Deploy the root `Dockerfile` to a Node/container service, or use `npm ci && npm run build:api` and `npm run start:api` on a Node 24+ service. The hosting provider must be able to fetch the source (the Sites Git repository is private).

Configure these server-only environment settings in the host's secret manager:

- `NODE_ENV=production`
- `HOST=0.0.0.0` (the provider supplies `PORT`; the container defaults to 4000)
- `WEB_ORIGIN=https://your-frontend.example`
- `MONGODB_DB=roopantar`
- `MONGODB_URI` from the dedicated database user's private Atlas connection string.

Set the host readiness/health check path to `/api/ready`. It returns 503 until the connection, declared indexes, and ping succeed, and 200 when ready. The production process exits unsuccessfully if initial database setup fails. The existing `/api/health` is an informational health endpoint and reports current database dependency status independently.

Readiness verification: check the deployed `/api/ready` and `/api/health`, then use Atlas to inspect the indexes. Do not allow all IP addresses or use admin credentials just to pass health checks. Before opening business endpoints, configure reliable provider egress, set a dedicated DB user and add authentication and authorization. The website's existing Worker remains independent until the external service has passed these checks.
