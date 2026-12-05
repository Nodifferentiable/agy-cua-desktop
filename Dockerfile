FROM node:22-alpine

WORKDIR /app
COPY package.json plugin.json mcp_config.json ./
COPY dist/mcp-server.mjs ./dist/mcp-server.mjs
COPY dist/pre-tool-guard.mjs ./dist/pre-tool-guard.mjs

ENV NODE_ENV=production

USER node

ENTRYPOINT ["node", "/app/dist/mcp-server.mjs"]
