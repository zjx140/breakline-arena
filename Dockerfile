FROM node:26-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir -p /data && chown node:node /data
COPY index.html server.mjs ./
COPY src/ ./src/
COPY server/ ./server/
COPY scripts/backup-accounts.mjs ./scripts/
ENV NODE_ENV=production BREAKLINE_HOST=0.0.0.0 BREAKLINE_DATA_DIR=/data PORT=5173
USER node
EXPOSE 5173
CMD ["node","server.mjs"]
