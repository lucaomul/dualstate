FROM node:24.22.3-bookworm-slim
COPY --chmod=0555 check.sh /opt/dualstate/check.sh
USER 65532:65532
ENTRYPOINT ["/bin/sh", "/opt/dualstate/check.sh"]
