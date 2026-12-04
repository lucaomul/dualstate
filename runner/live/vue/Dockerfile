ARG BASE=dualstate-live:local
FROM ${BASE}
USER root
WORKDIR /opt/dualstate-vue
COPY vue/package.json vue/package-lock.json ./
RUN --mount=type=secret,id=npm_ca NODE_EXTRA_CA_CERTS=$(test ! -f /run/secrets/npm_ca || echo /run/secrets/npm_ca) npm ci --no-audit --no-fund --ignore-scripts && npm cache clean --force
COPY --chmod=0644 live.mjs /opt/react/live.mjs
USER 65532:65532
