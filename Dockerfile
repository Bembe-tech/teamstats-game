# TeamStats.Pro game server (OpenFront fork) for Railway or any Docker host.
# Build from the repo root:  docker build .
# Runtime env: PORT (Railway sets it), ACCESS_KEY (secret of the host link /?key=...),
# optional NUM_WORKERS (default 1), DOMAIN (the public host name).
FROM node:24-slim

WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    GAME_ENV=prod \
    NUM_WORKERS=1 \
    INSTANCE_LETTER=a \
    HUSKY=0
# OpenFront v0.37 needs npm 12 (package.json engines)
RUN npm install --global --ignore-scripts npm@12.1.0

# The workspace manifests come along so npm ci can link
# node_modules/@openfront/* to packages/*.
COPY package.json package-lock.json .npmrc ./
COPY packages/engine/package.json ./packages/engine/
COPY packages/engine-api/package.json ./packages/engine-api/
COPY packages/engine-lib/package.json ./packages/engine-lib/
COPY packages/shared/package.json ./packages/shared/
COPY packages/zbin/package.json ./packages/zbin/
RUN npm ci --ignore-scripts

COPY . .
# Client build: theme inlined into index.html, then Vite into static/
RUN node teamstats/inline-theme.cjs && npx vite build \
 && node teamstats/compress-maps.cjs \
 && rm -rf proprietary

EXPOSE 8080
CMD ["sh", "teamstats/start.sh"]
