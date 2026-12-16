# Design system

The interface is implemented in `apps/web/src/app/styles.css` with React components under `apps/web/src/components/` and `apps/web/src/app/`. The design uses editorial serif headings and source text with compact sans-serif and monospaced labels.

## Tokens and type

The `:root` variables in `styles.css` define paper and surface backgrounds, ink and muted text, green and gold accents, borders, and source highlighting. `.dark` overrides those tokens for the dark reading-room theme. Update token values rather than introducing a one-off color when a component uses an existing role.

The page loads Instrument Serif for display headings, Source Serif 4 for book text, Inter for interface copy, and IBM Plex Mono for metadata labels. Font files are installed from the packages listed in `apps/web/package.json`; see [attributions](attributions.md).

## Layout and behavior

- The search workspace adapts at 800px and 620px breakpoints.
- Reader and citation layouts use a narrow text measure; source text wraps long tokens to avoid horizontal overflow.
- Saved passage IDs are stored in browser local storage. Theme state is currently in memory and resets on reload.
- Search state is reflected in URL query parameters so results can be reopened and shared.
- Reduced-motion preferences are honored by the stylesheet.

Use semantic headings, labels, keyboard-operable controls, visible focus, and descriptive link names. Keep WCAG 2.2 AA axe checks and 390–1920px viewport coverage passing with `pnpm --dir apps/web test:e2e`. The test suite is an automated check, not a substitute for keyboard and screen-reader review of new interaction patterns.

## Validation

```bash
pnpm --dir apps/web lint
pnpm typecheck
pnpm build
pnpm --dir apps/web test
pnpm --dir apps/web test:e2e
```
