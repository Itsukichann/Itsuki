# Example scraper

The scrapers behind the downloader and uploader commands are not
included in this repository. This folder is a template showing the
shape one takes:

```
src/scrapers/
  index.js      registry: listScrapers() and loadScraper(name)
  <name>/
    index.js    the only entry point the bot imports; re-exports only
    <name>.js   the implementation
    README.md   what it does, its limits, the hosts it talks to
```

To add your own scraper:

1. Copy this folder to `src/scrapers/<name>/` and implement it with
   plain Node.js and zero npm dependencies.
2. Register it in `src/scrapers/index.js` with a name, a one-line
   description, and the entry path.
3. Call it from a command through `loadScraper('<name>')`. It is
   imported on first use only and cached afterwards.

See `../README.md` for the full rules.
