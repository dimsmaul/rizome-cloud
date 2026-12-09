# Build context: the rizome-sina folder (needs rizome-rs/ and rizome-cloud/).
FROM oven/bun:1 AS web
WORKDIR /web
COPY rizome-cloud/web/package.json rizome-cloud/web/bun.lock* ./
RUN bun install --frozen-lockfile
COPY rizome-cloud/web/ ./
RUN bun run build

FROM rust:1.93-bookworm AS server
WORKDIR /src
COPY rizome-rs/ rizome-rs/
COPY rizome-cloud/server/ rizome-cloud/server/
RUN cd rizome-cloud/server && cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=server /src/rizome-cloud/server/target/release/rizome-cloud /usr/local/bin/rizome-cloud
COPY --from=web /web/dist /app/web/dist
WORKDIR /app
ENV RIZOME_CLOUD_WEB=/app/web/dist RIZOME_CLOUD_DATA=/data RIZOME_CLOUD_ADDR=0.0.0.0:8080
VOLUME /data
EXPOSE 8080
CMD ["rizome-cloud"]
