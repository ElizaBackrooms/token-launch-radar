#!/bin/sh
# Regenerate the 3 required screenshots with any headless Chrome/Chromium.
# Builds the dashboard into out/ first (data.js must sit beside dashboard/),
# then shoots: 1-board, 2-detail, 3-filtered into screenshots/.
# Usage: INPUT=path/to/snapshot.json CHROME=/path/to/chrome ./screenshots.sh
# Optional: DETAIL_SLUG=<slug> (default polymarket-international)
# Screenshots must end up 3-4 images, each <=512 KiB, long side <=1440,
# short side >=800: 1440x1000 below satisfies the pixel rules; check bytes
# with ls -lh and recompress if one exceeds 512 KiB (aim 300-350 KB each).
set -e
cd "$(dirname "$0")"
INPUT="${INPUT:-/input/snapshot.json}"
DETAIL_SLUG="${DETAIL_SLUG:-polymarket-international}"
CHROME="${CHROME:-$(command -v google-chrome || command -v chromium || command -v chromium-browser || echo /opt/meta-chromium/chrome)}"
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$INPUT" --allow-missing-screenshots
mkdir -p screenshots
"$CHROME" --headless --no-sandbox --disable-gpu --hide-scrollbars --window-size=1440,1000 \
  --screenshot=screenshots/1-board.png "file://$PWD/out/dashboard/index.html"
"$CHROME" --headless --no-sandbox --disable-gpu --hide-scrollbars --window-size=1440,1000 \
  --screenshot=screenshots/2-detail.png "file://$PWD/out/dashboard/index.html?detail=$DETAIL_SLUG"
"$CHROME" --headless --no-sandbox --disable-gpu --hide-scrollbars --window-size=1440,1000 \
  --screenshot=screenshots/3-filtered.png "file://$PWD/out/dashboard/index.html?category=Lending&minTvl=10000000"
ls -lh screenshots/
echo "Now rerun without the flag to copy screenshots and build the dossier:"
echo "  MAKEFUN_OUTPUT_DIR=out node main.ts --input \"$INPUT\""
