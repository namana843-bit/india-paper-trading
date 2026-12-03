FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
ENV PORT=3000 DB_PATH=/data/paper.db
VOLUME /data
EXPOSE 3000
CMD ["node", "--no-warnings", "server/index.js"]
