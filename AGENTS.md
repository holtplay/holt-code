# Rules for working on Holt Code

## Interface

- Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
- No slogans, taglines or marketing lines anywhere in the interface.
- The interface must not read like a manual. When something is unclear, fix the design (position, grouping, state, affordance); do not add a sentence that explains it.
- Spend the time on UI/UX thinking, not on captions for vague problems.
- No DOM. Everything on screen is rendered by the engine (`@holtjs/stage`), including text, buttons, scrollbars and overlays. Native menus and system panels are the only exceptions.

## Checking a change

The app only builds on macOS. Every pull request and every push to `main` runs `.github/workflows/build.yml` on a Mac runner: it builds tsn at the commit in `.tsn-version`, builds the app, renders the frames listed in `scripts/snapshots.sh`, and uploads the screenshots and the zipped app. Look at the screenshots before merging.
