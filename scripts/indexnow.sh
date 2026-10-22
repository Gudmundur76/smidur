#!/usr/bin/env bash
# Pushes the public landing URLs to IndexNow (Bing, Yandex, etc.). Key file lives at client/public/<key>.txt.
set -euo pipefail
KEY_FILE=$(ls client/public/*.txt | xargs -n1 basename | grep -E '^[0-9a-f]{32}\.txt$' | head -1)
KEY=${KEY_FILE%.txt}
URLS=$(curl -s https://amplify.is/sitemap.xml | grep -o '<loc>[^<]*' | sed 's/<loc>//' | python3 -c 'import sys,json;print(json.dumps([l.strip() for l in sys.stdin if l.strip()]))')
curl -s -o /dev/null -w "IndexNow HTTP %{http_code}\n" -X POST https://api.indexnow.org/indexnow -H 'Content-Type: application/json; charset=utf-8' \
  -d "{\"host\":\"amplify.is\",\"key\":\"$KEY\",\"keyLocation\":\"https://amplify.is/$KEY.txt\",\"urlList\":$URLS}"
