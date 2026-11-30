FROM node:22-alpine

RUN apk add --no-cache ffmpeg python3 py3-pip \
  && pip3 install --no-cache-dir --break-system-packages edge-tts

WORKDIR /app

COPY package*.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

EXPOSE 3000

CMD ["sh", "-c", "node scripts/apply-migrations.mjs && exec node server.mjs"]
