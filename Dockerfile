# Build stage
FROM node:20-alpine AS build

WORKDIR /app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm install --legacy-peer-deps

# Copy source and build
COPY . .
RUN npm run build

# Production stage
FROM node:20-alpine

WORKDIR /app

# Copy built assets and server script
COPY --from=build /app/dist ./dist
COPY --from=build /app/package*.json ./
COPY --from=build /app/server.js ./
COPY --from=build /app/security.js ./
COPY --from=build /app/seo.js ./
COPY --from=build /app/src/config/relays.json ./src/config/relays.json

# Install only production dependencies
RUN npm install --omit=dev --legacy-peer-deps

# Expose port 6767
EXPOSE 6767

CMD ["node", "server.js"]
