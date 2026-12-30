# Build with the repository root as context.
FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS build
WORKDIR /src
COPY . .
RUN bash hosted/build.sh /release

FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
COPY --from=build /release/ /journal/
WORKDIR /journal
ARG JOURNAL_IMAGE_COMMIT
ENV JOURNAL_IMAGE_COMMIT=$JOURNAL_IMAGE_COMMIT
LABEL org.opencontainers.image.revision=$JOURNAL_IMAGE_COMMIT
USER node
CMD ["./node", "--no-experimental-sqlite", "hosted/web.ts"]
