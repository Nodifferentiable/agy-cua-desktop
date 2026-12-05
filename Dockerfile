FROM node:22-alpine

WORKDIR /app
COPY package.json plugin.json mcp_config.json hooks.json LICENSE ./
COPY dist/ ./dist/
COPY scripts/install.mjs ./scripts/install.mjs

ENV NODE_ENV=production

USER node

ENTRYPOINT ["node", "/app/dist/mcp-server.mjs"]
