#!/usr/bin/env sh
set -eu

LISTEN_PORT="${PORT:-8080}"

cat <<EOF > /etc/nginx/conf.d/callsense.conf
server {
    listen ${LISTEN_PORT};
    server_name _;
    client_max_body_size 100M;

    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }

    location = /health {
        proxy_pass http://127.0.0.1:8000/health;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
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

# Start FastAPI backend in background
cd /app/backend
uvicorn main:app --host 127.0.0.1 --port 8000 &

# Start Next.js frontend in background
cd /app/frontend
npx next start -H 127.0.0.1 -p 3000 &

# Run Nginx in foreground on $PORT
exec nginx -g "daemon off;"
