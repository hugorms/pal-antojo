FROM node:20-alpine

RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-spa imagemagick

WORKDIR /app

# Dependencias del backend
COPY servidor/package*.json /app/servidor/
RUN cd /app/servidor && npm install --omit=dev

# Código del backend y archivos web estáticos (excluye base-de-datos y android-caja vía .dockerignore)
COPY servidor/ /app/servidor/
COPY index.html menu.js /app/web/
COPY fotos/ /app/web/fotos/
COPY admin/ /app/web/admin/
COPY app/ /app/web/app/
COPY caja/ /app/web/caja/
COPY delivery/ /app/web/delivery/
COPY pantalla/ /app/web/pantalla/

RUN mkdir -p /data/media

ENV NODE_ENV=production \
    PORT=3000 \
    WEB_DIR=/app/web \
    DATA_DIR=/data/media

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "/app/servidor/index.js"]
