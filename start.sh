#!/usr/bin/env sh
set -eu

LISTEN_PORT="${PORT:-8080}"

EXTRA_LISTEN=""
if [ "${LISTEN_PORT}" != "3000" ]; then
    EXTRA_LISTEN="listen 3000;"
fi

cat <<EOF > /etc/nginx/conf.d/callsense.conf
server {
    listen ${LISTEN_PORT};
    ${EXTRA_LISTEN}
    server_name _;
    client_max_body_size 100M;

    location /api/ {
        proxy_pass http://127.0.0.1:8001;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }

    location = /health {
        proxy_pass http://127.0.0.1:8001/health;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
    }

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

# Start FastAPI backend on internal port 8001
cd /app/backend
PORT=8001 uvicorn main:app --host 127.0.0.1 --port 8001 &

# Start Next.js frontend on internal port 3001
cd /app/frontend
PORT=3001 npx next start -H 127.0.0.1 -p 3001 &

# Run Nginx in foreground on Railway's $PORT (and 3000 if different)
exec nginx -g "daemon off;"
