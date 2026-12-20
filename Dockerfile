# Deployment-only Node/Mongoose service. The private Sites UI stays separate.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/api/tsconfig.json apps/api/tsconfig.json
COPY apps/api/src apps/api/src
COPY packages/contracts/src packages/contracts/src
RUN npm run build:api && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/build ./build
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 CMD ["node","--input-type=module","-e","const r=await fetch('http://127.0.0.1:'+process.env.PORT+'/api/ready'); if(!r.ok) process.exit(1)"]
CMD ["node","build/apps/api/src/server.js"]
