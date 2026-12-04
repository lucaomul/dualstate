ARG BASE=node:24.22.3-bookworm-slim
FROM ${BASE}
COPY --chmod=0555 check.sh /opt/dualstate/check.sh
USER 65532:65532
ENTRYPOINT ["/bin/sh", "/opt/dualstate/check.sh"]
ARG STRUCTURED_TESTS=0
ENV DUALSTATE_STRUCTURED_TESTS=$STRUCTURED_TESTS
COPY --chmod=0444 test-reporter.mjs /opt/dualstate/test-reporter.mjs
