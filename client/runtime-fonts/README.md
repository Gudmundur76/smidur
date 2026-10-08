# Runtime fonts (design skills)

Self-hosted fonts used by Amplify design skills inside the sandboxed preview of generated apps
(`shared/runtimeFonts.ts`). `scripts/build-runtime.mjs` copies them to `client/public/runtime/fonts/`
(served at `/runtime/fonts/`). Files are the Latin subsets from Fontsource (woff2) and include the
Icelandic letters þ ð æ ö á é í ó ú ý.

All fonts are licensed under the **SIL Open Font License 1.1** (https://openfontlicense.org) by their
respective authors: Fraunces (Undercase Type), Manrope (Mikhail Sharanda), Instrument Serif (Instrument),
Hanken Grotesk (Hanken Design Co.), Young Serif (Bastien Sozeau), Figtree (Erik Kennedy), Archivo
(Omnibus-Type), IBM Plex Mono (IBM), Cormorant (Christian Thalmann), Nunito Sans and Nunito (Vernon Adams,
Jacques Le Bailly), Anton (Vernon Adams), JetBrains Mono (JetBrains), Plus Jakarta Sans (Tokotype),
Bricolage Grotesque (Mathieu Triay), Inter (The Inter Project Authors; variable `wght` 100–900 and `opsz` 14–32 axes). The fonts may be used, bundled and redistributed with software;
they may not be sold by themselves.

The full license text is in `OFL.txt`; Inter's copyright notice and license are in `LICENSE-Inter.txt`.
