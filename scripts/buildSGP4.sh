#!/bin/sh
# Bundles the SGP4 propagator of satellite.js (MIT) for the browser, without the
# parts the radar does not use (WebAssembly, look angles, transforms).
# Needs the dev dependencies (npm install) and downloads esbuild with npx.
set -e
cd "$(dirname "$0")/.."
D=node_modules/satellite.js/dist
printf "export { json2satrec } from './%s/io.js';\nexport { sgp4 } from './%s/propagation.js';\n" "$D" "$D" > .sgp4-entry.js
npx --yes esbuild .sgp4-entry.js --bundle --minify --format=iife --global-name=Sat \
  --banner:js="/* satellite.js 7.2.0, SGP4 only. MIT License, Copyright (C) 2013 Shashwat Kandadai, UCSC Jack Baskin School of Engineering and contributors */" \
  --outfile=public/js/vendor/satellite.min.js
rm .sgp4-entry.js
