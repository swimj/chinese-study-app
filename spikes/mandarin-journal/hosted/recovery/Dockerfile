FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      age awscli ca-certificates openssl postgresql-client-17 \
    && rm -rf /var/lib/apt/lists/* \
    && aws s3api put-object --generate-cli-skeleton input | grep -q IfNoneMatch
COPY hosted/recovery/copy.sh /copy.sh
USER nobody
CMD ["timeout", "--kill-after=30s", "2h", "bash", "/copy.sh"]
