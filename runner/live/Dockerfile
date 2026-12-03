ARG BASE=dualstate-react:local
FROM ${BASE}
USER root
RUN apt-get update && apt-get install -y --no-install-recommends chromium chromium-sandbox && rm -rf /var/lib/apt/lists/*
COPY typescript /opt/react/node_modules/typescript
COPY playwright-core /opt/react/node_modules/playwright-core
COPY live.mjs /opt/react/live.mjs
RUN chmod -R a+rX /opt/react/node_modules/typescript /opt/react/node_modules/playwright-core /opt/react/live.mjs
USER 65532:65532
