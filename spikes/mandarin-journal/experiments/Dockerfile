FROM node:24.24.0-alpine
WORKDIR /experiment
COPY worker.mjs run.json sense-catalog.sample.json ./
USER node
CMD ["node", "--no-experimental-sqlite", "worker.mjs"]
