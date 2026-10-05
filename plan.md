
## Phase 8 — Publish og public share

Project publish geymir current version sem publishedVersion, býr til stable publicSlug og skrifar audit event í sömu transaction. Unpublish fjarlægir public state en eyðir engu. `/share/:slug` er public route sem les aðeins published project/version og notar read-only renderer; entity data og mutations eru ekki aðgengileg í public share. Publish-smellurinn er meðvitað confirmation boundary þar sem hann gerir app opinbert.
