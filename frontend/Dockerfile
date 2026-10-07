# Продакшен-образ веб-части: собираем SPA и отдаём её через Caddy (он же — TLS и reverse-proxy на backend).
# Контекст сборки — КОРЕНЬ репозитория (нужен и frontend/, и Caddyfile):
#   docker build -f frontend/Dockerfile -t autoslot-caddy .

FROM node:24-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# tsc --noEmit && vite build (см. scripts.build)
RUN npm run build

FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
