#!/usr/bin/env bash
# Prepares a fresh EC2 Linux instance to run the suite.
#
#   ./ec2-setup.sh            # Docker (default): Ubuntu, Debian or Amazon Linux 2023
#   ./ec2-setup.sh --native   # Node 22 + Playwright browsers on the host: Ubuntu or Debian only
#
# Environment overrides:
#   REPO_URL    repository to clone (default: the public GitHub repo)
#   SUITE_DIR   where to clone it   (default: ~/wcag-playwright-suite)
#   REPO_REF    branch or tag to check out (default: main)
#
# Safe to re-run: it updates the existing checkout and rebuilds.
# Works as EC2 user data too (runs as root, clones into /root).
set -euo pipefail

MODE="docker"
case "${1:-}" in
  ""|--docker) MODE="docker" ;;
  --native) MODE="native" ;;
  -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1 (use --docker or --native)" >&2; exit 2 ;;
esac

REPO_URL="${REPO_URL:-https://github.com/msdordel/wcag-playwright-suite.git}"
SUITE_DIR="${SUITE_DIR:-$HOME/wcag-playwright-suite}"
REPO_REF="${REPO_REF:-main}"
IMAGE="wcag-suite"

SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"

. /etc/os-release
case "$ID" in
  ubuntu|debian) PKG="apt" ;;
  amzn) PKG="dnf" ;;
  *) echo "Unsupported OS: $ID. Use Ubuntu, Debian or Amazon Linux 2023." >&2; exit 1 ;;
esac

if [ "$MODE" = "native" ] && [ "$PKG" != "apt" ]; then
  echo "--native needs Ubuntu or Debian: 'playwright install --with-deps' cannot install browser" >&2
  echo "libraries on $PRETTY_NAME. Run without --native to use Docker instead." >&2
  exit 1
fi

pkg_install() {
  if [ "$PKG" = "apt" ]; then
    $SUDO apt-get update -y
    DEBIAN_FRONTEND=noninteractive $SUDO apt-get install -y "$@"
  else
    $SUDO dnf install -y "$@"
  fi
}

echo "==> Installing base packages"
pkg_install git curl ca-certificates

echo "==> Fetching the suite into $SUITE_DIR ($REPO_REF)"
if [ -d "$SUITE_DIR/.git" ]; then
  git -C "$SUITE_DIR" fetch --depth 1 origin "$REPO_REF"
  git -C "$SUITE_DIR" checkout -q FETCH_HEAD
else
  git clone --depth 1 --branch "$REPO_REF" "$REPO_URL" "$SUITE_DIR"
fi
cd "$SUITE_DIR"

if [ "$MODE" = "docker" ]; then
  if ! command -v docker >/dev/null; then
    echo "==> Installing Docker"
    if [ "$PKG" = "apt" ]; then pkg_install docker.io; else pkg_install docker; fi
  fi
  $SUDO systemctl enable --now docker
  # Lets this user run docker without sudo after logging in again.
  [ "$(id -u)" -ne 0 ] && $SUDO usermod -aG docker "$USER"

  # Keep the image's Playwright version in step with the lockfile.
  PW_VERSION="$(grep -A1 '"node_modules/@playwright/test": {' package-lock.json \
    | sed -n 's/.*"version": "\([^"]*\)".*/\1/p')"
  echo "==> Building image $IMAGE (Playwright ${PW_VERSION:-from Dockerfile default})"
  $SUDO docker build ${PW_VERSION:+--build-arg PLAYWRIGHT_VERSION="$PW_VERSION"} -t "$IMAGE" .

  cat <<EOF

Done. Run the suite (log out and back in first to drop the sudo):

  cd $SUITE_DIR
  mkdir -p playwright-report reports
  sudo docker run --rm --ipc=host -e SITES=workshop,dream \\
    -v "\$PWD/playwright-report:/suite/playwright-report" \\
    -v "\$PWD/reports:/suite/reports" $IMAGE

Pass Playwright arguments after the image name, e.g. '$IMAGE --grep @critical'.
EOF
else
  if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    echo "==> Installing Node 22"
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
    pkg_install nodejs
  fi
  echo "==> Installing npm dependencies"
  npm ci
  echo "==> Installing Playwright browsers and system libraries"
  $SUDO npx playwright install-deps
  npx playwright install

  cat <<EOF

Done. Run the suite:

  cd $SUITE_DIR
  CI=1 SITES=workshop,dream npx playwright test
EOF
fi

cat <<EOF

Results land in playwright-report/ and reports/ (static HTML). To look at them:
  - Copy them to your laptop: scp -r <user>@<instance>:$SUITE_DIR/{playwright-report,reports} .
    then open reports/browser-results.html, or 'npx playwright show-report playwright-report'
  - Or push them to S3: aws s3 sync reports/ s3://<bucket>/<prefix>/
The demo sites are inaccessible on purpose, so a non-zero exit code is expected.
EOF
