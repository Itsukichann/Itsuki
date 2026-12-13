# Scrapers

One folder per scraper, housed here so the bot can use them without
carrying them at boot. A scraper is a plain library, not a bot
feature: commands and event handlers are the glue that calls one.

## Layout

```
src/scrapers/
  index.js      registry: listScrapers() and loadScraper(name)
  README.md     this file
  <name>/
    index.js    the only entry point the bot imports; re-exports only
    ...         implementation files
    README.md   what it does, its limits, how it was verified
```

## Rules

- Register in `index.js` with a name, a one-line description, and the
  entry path. Adding a scraper is one folder plus one registry line.
- Lazy only. Nothing in this folder is imported at boot. Callers go
  through `loadScraper(name)`, which dynamic-imports on first use and
  caches the module. Never import a scraper file directly from a
  command or event module at the top level.
- No bot imports. A scraper must not import anything from the bot
  (`suki`, the store, config, or other bot modules). It must stay
  usable on its own, outside the bot.
- No side effects on import. Importing a scraper does no network,
  starts no timers, and touches no files.
- Zero npm dependencies. Node.js built-ins only, following the same
  rule as the standalone scraper tools. If a scraper ever needs a
  dependency, that is a design discussion first, not a silent install.
- No new network hosts without noting them. Each scraper README names
  the hosts it talks to.
- Verify before housing. A scraper lands here only after an offline
  harness and, where it talks to a live service, a live proof with
  the result recorded in its README.

## Sharing code

Shared helpers are extracted only when a second scraper actually
needs them. Until then, each scraper keeps its own copies and stays
independent.
