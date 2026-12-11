# Backend (bot webhook + JSON APIs + audio streaming) as a persistent
# process - same entry point as Render/Railway (server/index.js), not the
# Vercel serverless one (api/index.js).
FROM node:20-slim

WORKDIR /app

# Install deps first so this layer is cached unless package*.json changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Everything the server actually needs at runtime.
COPY server ./server
COPY backend ./backend

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
