# One container: builds the client, bundles the server, and the server hands out both.
# The game needs a long-lived process with WebSockets (not a serverless function).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
# Leave VITE_SERVER_URL empty for single-service hosting (the page talks to its own origin).
ARG VITE_SERVER_URL=""
ENV VITE_SERVER_URL=$VITE_SERVER_URL
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/client/dist client/dist
COPY --from=build /app/assets/maps assets/maps
RUN cd server && npm init -y >/dev/null && npm pkg set type=module && npm install --omit=dev ws@8
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "server/dist/server.js"]
