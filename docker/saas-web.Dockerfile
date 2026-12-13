# MedBridge SaaS workspaces (review build, static) served by nginx, which also proxies /api to the
# API container, so the browser sees one origin (no CORS needed in this layout). Build from the repo root:
#   docker build -f docker/saas-web.Dockerfile -t medbridge-saas-web .
# (docker/frontend.Dockerfile is the separate v1.1 UI image.)
FROM node:22-alpine AS build
WORKDIR /repo/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY data/ /repo/data/
COPY frontend/ ./
ARG VITE_API_BASE=""
ENV VITE_API_BASE=$VITE_API_BASE VITE_REVIEW_ENV=1
RUN npm run build:review

FROM nginx:1.27-alpine
COPY docker/nginx-saas.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/frontend/dist-review /usr/share/nginx/html
EXPOSE 80
