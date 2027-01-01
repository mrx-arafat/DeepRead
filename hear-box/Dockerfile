# The hearing box (server/hear-box.ts): turns what readers say into words for DeepRead, on a machine of its own.
# Build from the DeepRead folder: docker build -f hear-box/Dockerfile -t deepread-hear .
# More languages: add --build-arg HEAR_MODELS="en-ru-uk bn hi-mr-ur" (the names are in hear-box/fetch-files.mjs).
# Setup, settings and the firewall rule it needs: docs/self-hosting.md, "A hearing box for speaking".
FROM node:24-slim

WORKDIR /app
RUN echo '{"private": true, "type": "module"}' > package.json

# The speech engine and one model file for each name, fetched once into the image from a pinned commit, so the box
# starts without downloading anything. A file whose checksum is not that commit's is not kept and the build stops.
# They are other people's work: hear-box/NOTICE says whose, and their licence is kept beside them.
ARG HEAR_MODELS="en-ru-uk bn"
COPY hear-box/fetch-files.mjs hear-box/NOTICE hear-box/
RUN node hear-box/fetch-files.mjs hear-box/files ${HEAR_MODELS}

COPY shared/hear.ts shared/
COPY server/hear-box.ts server/hear-engine.ts server/

USER node
EXPOSE 8444
CMD ["node", "server/hear-box.ts"]
