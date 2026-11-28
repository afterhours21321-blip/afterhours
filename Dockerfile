FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

WORKDIR /app
ENV NODE_ENV=production \
    music_reader=yt-dlp

RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl ffmpeg; \
    rm -rf /var/lib/apt/lists/*; \
    case "$(dpkg --print-architecture)" in \
      amd64) asset=yt-dlp_linux; sha=249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d ;; \
      arm64) asset=yt-dlp_linux_aarch64; sha=fb847a2e4a9ddc8cf5fcfb4bb7f42ba8969ecf72068def0278074f9d300bd13c ;; \
      *) exit 1 ;; \
    esac; \
    curl --fail --location --retry 3 --silent --show-error "https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/$asset" -o /usr/local/bin/yt-dlp; \
    echo "$sha  /usr/local/bin/yt-dlp" | sha256sum --check -; \
    chmod 0755 /usr/local/bin/yt-dlp; \
    test "$(yt-dlp --version)" = '2026.11.23'; \
    ffmpeg -v error -f lavfi -i sine=frequency=440 -t 0.1 -ar 48000 -ac 2 -f null -

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY index.js ./
COPY src ./src
COPY scripts ./scripts

CMD ["node", "index.js"]
