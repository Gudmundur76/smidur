# Third-party notices

## apple-design skill — Emil Kowalski (MIT)

Amplify's "Fínvinnsla" craft rules (`shared/craft.ts`) and the "Tært gler" design skill
(`shared/designSkills.ts`) adapt and translate principles from the open `apple-design` skill in
https://github.com/emilkowalski/skills, which distils Apple's WWDC design talks for the web.
Amplify uses the principles only; it does not use or bundle Apple trademarks, fonts or imagery, and it is not
affiliated with or endorsed by Apple or the author.

```
MIT License

Copyright (c) 2026 Emil Kowalski

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## DESIGN.md format — Google Labs (Apache-2.0)

`server/designMd.ts` reads and writes files in the open DESIGN.md format
(https://github.com/google-labs-code/design.md). No code from that project is included.

## Runtime fonts (SIL Open Font License 1.1)

The self-hosted fonts in `client/runtime-fonts/` are licensed under the SIL Open Font License 1.1;
authors are listed in `client/runtime-fonts/README.md` and the full license text is in
`client/runtime-fonts/OFL.txt` (Inter: `client/runtime-fonts/LICENSE-Inter.txt`).

## node-html-parser (MIT)
Used server-side by "Endurgera vef" (Phase 34) to parse public HTML of a site the user is authorised to rebuild.
Copyright 2019 Tao Qiufeng (v9). Licensed under the MIT License — https://github.com/taoqf/node-html-parser/blob/main/LICENSE

## Postiz (external service, not bundled)
Amplify calls the public Postiz API (https://docs.postiz.com/public-api) as a client on behalf of each user's own Postiz account. No Postiz source code (AGPL-3.0, https://github.com/gitroomhq/postiz-app) is copied into, linked with or distributed as part of Amplify.
