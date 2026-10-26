#!/usr/bin/env bash
set -euo pipefail

SRC=/opt/grainbox/
mkdir -p $SRC

echo "==> setting up services"
cp ./init/grainbox.service ./init/grainbox-proxy.service /etc/systemd/system/

#Build proxy
echo "==> Proxy"
(cd ./proxy && CGO_ENABLED=0 /usr/local/go/bin/go build -o /usr/bin/grainbox-proxy .)

# bulild guest gateway
echo "==> Guest Gateway"
mkdir -p "$SRC/gateway"
(cd ./gateway && CGO_ENABLED=0 /usr/local/go/bin/go build -o $SRC/gateway/gateway .)

# build sandbox port scanner
echo "==> Ports helper"
mkdir -p "$SRC/ports"
(cd ./ports && CGO_ENABLED=0 /usr/local/go/bin/go build -o "$SRC/ports/ports" .)

#build client and server
echo "==> app"
export NODE_ENV=production
export NX_DAEMON=false

# 1. Compile your typescript code via Nx/pnpm
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != root ]]; then
	sudo -H -u "$SUDO_USER" pnpm build
else
	pnpm build
fi

# 2. Maintain the proper monorepo subfolder layout inside $SRC
mkdir -p $SRC/srv
cp -r ./dist/* srv/drizzle $SRC/srv/         # Copy build outputs to its subfolder
cp ./srv/package.json $SRC/srv/            # Keep package.json in its matching subfolder

# 3. Copy the workspace configuration files to the root of $SRC
cp ./pnpm-lock.yaml ./pnpm-workspace.yaml ./package.json $SRC/

# 4. Navigate to the new deployment staging folder
cd $SRC 

# 5. Fetch ALL monorepo dependencies into the local staging store
pnpm fetch --prod

# 6. Install dependencies for the 'srv' app using the offline store cache
pnpm install --offline --prod --filter srv

sudo -n systemctl daemon-reload
sudo -n systemctl reset-failed grainbox.service grainbox-proxy.service
sudo -n systemctl enable grainbox.service grainbox-proxy.service > /dev/null
sudo -n systemctl start grainbox.service grainbox-proxy.service  