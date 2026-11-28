# --- Build ---
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .

# URLs públicas de las APIs (las consume el navegador, no el contenedor)
ARG VITE_INVENTORY_URL=http://localhost:8001
ARG VITE_ORDERS_URL=http://localhost:8002
ARG VITE_BILLING_URL=http://localhost:8003
ARG VITE_DATALAKE_URL=http://localhost:8004
ENV VITE_INVENTORY_URL=$VITE_INVENTORY_URL \
    VITE_ORDERS_URL=$VITE_ORDERS_URL \
    VITE_BILLING_URL=$VITE_BILLING_URL \
    VITE_DATALAKE_URL=$VITE_DATALAKE_URL

RUN npm run build

# --- Serve ---
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
