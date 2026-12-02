FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24.22.3-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/* \
    && mkdir /data && chown node:node /data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./api
COPY --from=build /app/apps/web/dist ./web
ENV DUALSTATE_HOST=0.0.0.0 DUALSTATE_PORT=3001 DUALSTATE_DATA=/data DUALSTATE_WEB_ROOT=/app/web
EXPOSE 3001
USER node
CMD ["node", "/app/api/server.js"]
