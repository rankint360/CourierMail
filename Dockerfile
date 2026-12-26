ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json build.mjs ./
RUN npm ci --omit=dev --ignore-scripts
COPY web ./web
COPY server ./server
COPY platform ./platform
COPY scripts ./scripts
COPY .openai ./.openai
RUN node build.mjs
RUN chmod +x platform/entrypoint.sh
EXPOSE 10000
CMD ["sh", "platform/entrypoint.sh"]
