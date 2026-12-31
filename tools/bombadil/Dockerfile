FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    CHROME_PATH=/usr/bin/chromium \
    NODE_PATH=/opt/bombadil/node_modules

RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      ca-certificates \
      curl \
      fonts-dejavu-core \
      dumb-init \
      python3 \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /opt/bombadil/node_modules/@antithesishq/bombadil /opt/bombadil/specs \
    && curl -fsSL https://registry.npmjs.org/@antithesishq/bombadil/-/bombadil-0.9.0.tgz \
       | tar -xz --strip-components=1 -C /opt/bombadil/node_modules/@antithesishq/bombadil \
    && chmod +x /opt/bombadil/node_modules/@antithesishq/bombadil/binaries/bombadil-linux-x64 \
    && ln -sf /opt/bombadil/node_modules/@antithesishq/bombadil/binaries/bombadil-linux-x64 /usr/local/bin/bombadil \
    && ln -sf /usr/bin/chromium /usr/local/bin/google-chrome \
    && printf '{"name":"ga-bombadil-workspace","private":true}\n' > /opt/bombadil/package.json

WORKDIR /opt/bombadil
ENTRYPOINT ["dumb-init", "--"]
CMD ["bombadil", "--help"]
