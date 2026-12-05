# SPDX-License-Identifier: AGPL-3.0-or-later
# Servry als container. Geen build-stap en geen externe pakketten: Node.js voert de TypeScript direct uit
# en heeft SQLite ingebouwd.
#
#   docker build -f Containerfile -t servry .        of        podman build -t servry .
#   docker run -p 4310:4310 -p 9464:9464 -v servry-data:/data servry

# Pinned to a version and digest so a release can be rebuilt and verified; Dependabot proposes updates.
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5

LABEL org.opencontainers.image.title="Servry" \
      org.opencontainers.image.description="Servry — service you own. Open-source service management." \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.source="https://github.com/Servry/servry"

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
# Alleen de onderlinge koppelingen tussen de eigen pakketten; er wordt niets van internet gehaald.
RUN npm ci --offline --omit=dev --no-audit --no-fund \
 && npm cache clean --force \
 && mkdir -p /data \
 && chown node:node /data

USER node
VOLUME ["/data"]
EXPOSE 4310 9464
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:9464/healthz || exit 1
CMD ["node", "apps/server/src/main.ts"]
