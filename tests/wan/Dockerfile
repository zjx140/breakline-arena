FROM node:26-alpine
RUN apk add --no-cache chromium chromium-swiftshader font-noto-cjk
WORKDIR /client
RUN npm install --no-audit --no-fund --ignore-scripts playwright-core@1.66.0
COPY client.mjs observe.mjs receipt.mjs ./
USER node
CMD ["node","client.mjs"]
