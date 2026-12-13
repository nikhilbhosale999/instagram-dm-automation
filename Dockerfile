FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
# No runtime dependencies: the app uses only Node's built-in modules.
COPY package.json flows.json ./
COPY src ./src
# The SQLite database lives on a mounted volume so it survives restarts and redeploys.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
EXPOSE 3000
USER node
CMD ["node", "src/main.ts"]
