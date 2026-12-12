# SPDX-License-Identifier: AGPL-3.0-or-later
# Servry as a container. No build step and no external packages: Node.js runs the TypeScript directly
# and has SQLite built in.
#
#   docker build -f Containerfile -t servry .        or        podman build -t servry .
#   docker run -p 4310:4310 -p 9464:9464 -v servry-data:/data servry
#
# A slim image with only some modules: the code of the other modules is not in the image at all.
#   docker build -f Containerfile --build-arg SERVRY_MODULES=case-management,tmf-api -t servry-slim .
# Core is always included; a missing dependency stops the build. See docs/10-modules-and-packaging.md.

# Pinned to a version and digest so a release can be rebuilt and verified; Dependabot proposes updates.
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb

LABEL org.opencontainers.image.title="Servry" \
      org.opencontainers.image.description="Servry — service you own. Open-source service management." \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.source="https://github.com/Servry/servry"

# Modules to include; empty = every module.
ARG SERVRY_MODULES=""

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4310 \
    SERVRY_OPS_HOST=0.0.0.0 \
    SERVRY_OPS_PORT=9464 \
    SERVRY_DB=/data/servry.db

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps ./apps
# Only the links between the project's own packages; nothing is downloaded from the internet.
RUN npm ci --offline --omit=dev --no-audit --no-fund \
 && npm cache clean --force \
 && node apps/server/src/slim.ts "$SERVRY_MODULES" \
 && mkdir -p /data \
 && chown node:node /data

# The image's own selection is the default; set SERVRY_MODULES at run time to load fewer of the included modules.
ENV SERVRY_MODULES=${SERVRY_MODULES}

USER node
VOLUME ["/data"]
EXPOSE 4310 9464
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:9464/healthz || exit 1
CMD ["node", "apps/server/src/main.ts"]
