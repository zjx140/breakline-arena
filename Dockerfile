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
HEALTHCHECK --interval=15s --start-period=10s --start-interval=2s --timeout=4s --retries=3 \
  CMD node -e "const host=new URL(process.env.BREAKLINE_ORIGIN).host;require('http').get({host:'127.0.0.1',port:5173,path:'/healthz',headers:{Host:host}},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node","server.mjs"]
