ARG BASE=dualstate-check-runner:local
FROM ${BASE}
USER root
WORKDIR /opt/dualstate-vitest
COPY vitest/package.json vitest/package-lock.json ./
RUN --mount=type=secret,id=npm_ca NODE_EXTRA_CA_CERTS=$(test ! -f /run/secrets/npm_ca || echo /run/secrets/npm_ca) npm ci --no-audit --no-fund --ignore-scripts && npm cache clean --force
COPY --chmod=0444 vitest/reporter.mjs vitest/runner-config.mjs ./
COPY --chmod=0555 check.sh /opt/dualstate/check.sh
ENV DUALSTATE_STRUCTURED_TESTS=vitest
USER 65532:65532
