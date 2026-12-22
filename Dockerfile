FROM debian:bookworm-slim AS untrunc-build
WORKDIR /tmp
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    g++ \
    git \
    make \
    yasm \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 5 https://github.com/anthwlock/untrunc /tmp/untrunc \
    && git -C /tmp/untrunc checkout 9d86ec9ef2ffed1bf8131abe80742c0574db52b6 \
    && make -C /tmp/untrunc FF_VER=3.3.9

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json ./
COPY package-lock.json ./
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    imagemagick \
    ghostscript \
    libheif1 \
    poppler-utils \
    ffmpeg \
    mkvtoolnix \
    curl \
    ca-certificates \
    unzip \
    tini \
    && rm -rf /var/lib/apt/lists/*

RUN curl --fail --location --silent --show-error https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_linux -o /usr/local/bin/yt-dlp \
    && echo "57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a  /usr/local/bin/yt-dlp" | sha256sum --check --status \
    && chmod 0755 /usr/local/bin/yt-dlp

RUN curl --fail --location --silent --show-error https://github.com/denoland/deno/releases/download/v2.9.9/deno-x86_64-unknown-linux-gnu.zip -o /tmp/deno.zip \
    && echo "96d071a7efe3104f3aab665ea4cfd7be8268a9b0e1ecdb4648b0108da91dd909  /tmp/deno.zip" | sha256sum --check --status \
    && unzip -p /tmp/deno.zip deno > /usr/local/bin/deno \
    && chmod 0755 /usr/local/bin/deno \
    && rm -f /tmp/deno.zip

COPY --from=untrunc-build /tmp/untrunc/untrunc /usr/local/bin/untrunc

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/worker ./worker
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/package-lock.json ./package-lock.json
RUN npm prune --omit=dev
RUN mkdir -p /app/data/jobs

VOLUME ["/app/data"]
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
