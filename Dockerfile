FROM node:22-slim AS builder

WORKDIR /app

RUN npm install -g pnpm@12.19.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm exec tsc

# Servidor de ejecución (solo producción y compilado)
FROM node:22-slim

WORKDIR /app

# Lee PDF: pdftotext saca el texto y pdftoppm dibuja las páginas escaneadas.
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@12.19.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY --from=builder /app/dist ./dist

LABEL app=rag-enchufable

ENV PORT=8000
ENV HOST=0.0.0.0
ENV NODE_ENV=production
ENV SQLITE_DB_PATH=/app/data/rag.db

RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node

EXPOSE 8000

CMD ["node", "dist/index.js"]
