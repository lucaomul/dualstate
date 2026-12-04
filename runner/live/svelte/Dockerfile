ARG BASE=dualstate-live:batch01-vue
FROM ${BASE}
USER root
RUN --mount=type=bind,target=/inputs --mount=type=secret,id=npm_ca \
    mkdir -p /opt/dualstate-svelte && cd /opt/dualstate-svelte && \
    cp /inputs/svelte/package*.json ./ && \
    NODE_EXTRA_CA_CERTS=$(test ! -f /run/secrets/npm_ca || echo /run/secrets/npm_ca) npm ci --no-audit --no-fund --ignore-scripts && \
    npm cache clean --force && install -m 0644 /inputs/live.mjs /opt/react/live.mjs
USER 65532:65532
