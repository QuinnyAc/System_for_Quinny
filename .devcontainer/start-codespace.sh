#!/usr/bin/env bash
set -euo pipefail

if [[ "${CODESPACES:-false}" != "true" ]]; then
  exit 0
fi

WEB_URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"

# Refresh the Codespaces-specific .env on every start so an existing Codespace
# picks up routing/auth configuration changes without being rebuilt.
bash .devcontainer/post-create.sh >/dev/null

# Docker-in-Docker can still be starting when Codespaces runs postStartCommand.
# Wait for the daemon instead of failing the whole application startup.
echo "Waiting for Docker daemon..."
for _ in $(seq 1 60); do
  if docker info >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon did not become ready in time." >&2
  exit 1
fi

# Start/restart the existing Creator Ops stack. Existing named volumes are kept,
# so PostgreSQL data survives normal stop/start cycles of this codespace.
echo "Starting Creator Ops..."
docker compose up -d --build

# Wait for local listeners. Browser traffic only needs the web port; FastAPI is
# reached by Next.js over the internal Docker network.
for port in 3000 8000; do
  ready=false
  for _ in $(seq 1 60); do
    if curl -fsS "http://localhost:${port}" >/dev/null 2>&1; then
      ready=true
      break
    fi
    sleep 2
  done
  if [[ "${ready}" != "true" ]]; then
    echo "Port ${port} did not become ready in time." >&2
    exit 1
  fi
done

# Codespaces creates forwarded ports as private by default. Lifecycle timing can
# briefly recreate the forwarded port after the app starts, so retry and verify
# the visibility change instead of hiding a one-shot failure. Port 8000 remains
# private because the web container proxies API requests internally.
if command -v gh >/dev/null 2>&1; then
  echo "Restoring public visibility for Creator Ops Web (3000)..."
  public_port_ready=false
  for attempt in $(seq 1 20); do
    if gh codespace ports visibility 3000:public -c "${CODESPACE_NAME}"; then
      # Apply it once more after a short pause to survive a late auto-forward
      # refresh during Codespaces startup.
      sleep 2
      if gh codespace ports visibility 3000:public -c "${CODESPACE_NAME}"; then
        public_port_ready=true
        break
      fi
    fi
    echo "Port 3000 is not ready for sharing yet (attempt ${attempt}/20)."
    sleep 3
  done

  if [[ "${public_port_ready}" != "true" ]]; then
    echo "Warning: port 3000 could not be made public automatically." >&2
    echo "Run: gh codespace ports visibility 3000:public -c ${CODESPACE_NAME}" >&2
  fi
else
  echo "Warning: GitHub CLI is unavailable; port 3000 remains private." >&2
fi

cat <<EOF

Creator Ops is ready in GitHub Codespaces.
Web: ${WEB_URL}
API: proxied through ${WEB_URL}/api/v1

EOF
