#!/usr/bin/env bash
# Prepares a fresh EC2 Linux instance to run the suite.
#
#   ./ec2-setup.sh            # Docker (default): Ubuntu, Debian or Amazon Linux 2023
#   ./ec2-setup.sh --native   # Node 22 + Playwright browsers on the host: Ubuntu or Debian only
#   RUNNER_TOKEN=... ./ec2-setup.sh --runner
#                             # --native, plus a GitHub Actions self-hosted runner service
#
# Environment overrides:
#   REPO_URL       repository to clone (default: the public GitHub repo)
#   SUITE_DIR      where to clone it   (default: ~/wcag-playwright-suite)
#   REPO_REF       branch or tag to check out (default: main)
#   RUNNER_TOKEN   --runner only, required: a registration token (valid 1 hour). From your laptop:
#                  gh api -X POST repos/msdordel/wcag-playwright-suite/actions/runners/registration-token -q .token
#   RUNNER_LABELS  --runner only: extra labels (default: a11y), which the workflow's A11Y_RUNNER variable names
#   RUNNER_NAME    --runner only: name shown in GitHub (default: the hostname)
#
# Safe to re-run: it updates the existing checkout and rebuilds; an already registered runner is kept.
# --docker and --native work as EC2 user data (runs as root, clones into /root).
# --runner must run as a normal user (e.g. ubuntu): the Actions runner refuses to run as root.
set -euo pipefail

MODE="docker"
case "${1:-}" in
  ""|--docker) MODE="docker" ;;
  --native) MODE="native" ;;
  --runner) MODE="runner" ;;
  -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1 (use --docker, --native or --runner)" >&2; exit 2 ;;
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

if [ "$MODE" != "docker" ] && [ "$PKG" != "apt" ]; then
  echo "--$MODE needs Ubuntu or Debian: 'playwright install --with-deps' cannot install browser" >&2
  echo "libraries on $PRETTY_NAME. Use an Ubuntu AMI, or run without options to use Docker." >&2
  exit 1
fi

if [ "$MODE" = "runner" ]; then
  if [ "$(id -u)" -eq 0 ]; then
    echo "--runner must run as a normal user (e.g. ubuntu), not root: the Actions runner refuses root." >&2
    exit 1
  fi
  if [ -z "${RUNNER_TOKEN:-}" ] && [ ! -f "$HOME/actions-runner/.runner" ]; then
    echo "--runner needs RUNNER_TOKEN. Create one from your laptop (valid 1 hour):" >&2
    echo "  gh api -X POST repos/msdordel/wcag-playwright-suite/actions/runners/registration-token -q .token" >&2
    exit 1
  fi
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

if [ "$MODE" = "runner" ]; then
  RUNNER_DIR="$HOME/actions-runner"
  if [ -f "$RUNNER_DIR/.runner" ]; then
    echo "==> Runner already registered in $RUNNER_DIR; leaving it as is"
  else
    case "$(uname -m)" in
      x86_64) RUNNER_ARCH="x64" ;;
      aarch64|arm64) RUNNER_ARCH="arm64" ;;
      *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;;
    esac
    RUNNER_VERSION="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest \
      | sed -n 's/.*"tag_name": "v\([^"]*\)".*/\1/p')"
    echo "==> Installing GitHub Actions runner $RUNNER_VERSION ($RUNNER_ARCH) in $RUNNER_DIR"
    mkdir -p "$RUNNER_DIR"
    curl -fsSL "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-${RUNNER_ARCH}-${RUNNER_VERSION}.tar.gz" \
      | tar -xz -C "$RUNNER_DIR"
    cd "$RUNNER_DIR"
    $SUDO ./bin/installdependencies.sh
    ./config.sh --unattended --replace \
      --url "${REPO_URL%.git}" \
      --token "$RUNNER_TOKEN" \
      --name "${RUNNER_NAME:-$(hostname)}" \
      --labels "${RUNNER_LABELS:-a11y}"
    $SUDO ./svc.sh install "$USER"
    $SUDO ./svc.sh start
  fi

  cat <<EOF

The runner is a system service and starts on boot. Point the workflow at it once, from your laptop:

  gh variable set A11Y_RUNNER --body ${RUNNER_LABELS:-a11y} -R msdordel/wcag-playwright-suite

From then on, manual runs, pull requests from this repo and the weekly schedule use this instance.
Pull requests from forks always stay on GitHub-hosted runners.
To switch back: gh variable delete A11Y_RUNNER -R msdordel/wcag-playwright-suite
EOF
  exit 0
fi

cat <<EOF

Results land in playwright-report/ and reports/ (static HTML). To look at them:
  - Copy them to your laptop: scp -r <user>@<instance>:$SUITE_DIR/{playwright-report,reports} .
    then open reports/browser-results.html, or 'npx playwright show-report playwright-report'
  - Or push them to S3: aws s3 sync reports/ s3://<bucket>/<prefix>/
The demo sites are inaccessible on purpose, so a non-zero exit code is expected.
EOF
