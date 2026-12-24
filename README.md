# ImageGen Photobooth Demo

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)
[![CI](https://github.com/openai/openai-imagegen-demo/actions/workflows/ci.yml/badge.svg)](https://github.com/openai/openai-imagegen-demo/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-blue)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4)](https://tailwindcss.com/)

Capture or upload a portrait and create several styles with the [OpenAI Image API](https://developers.openai.com/api/reference/resources/images/methods/edit). The demo defaults to **GPT Image 2.6 Sunburst** for fine detail. Choose **GPT Image 2.6 Flare** for faster iteration. These are the two recommended models in the picker.

The browser remembers an explicit model choice when local storage is available. Earlier models remain selectable for compatibility. New sessions and API requests that omit the model use `gpt-image-2.6-sunburst`.

Learn more about image generation and see examples in our [dedicated guide](https://developers.openai.com/api/docs/guides/image-generation).

![Screenshot of the photobooth input screen](./public/screenshot.png)

## Features

- Image capture or upload
- Sunburst / Flare / GPT Image 2 model selector on desktop and mobile
- Complexity selector for GPT Image 2.6 Sunburst and Flare: low, medium, or high (default)
- Built-in style presets
- Integration with the OpenAI Image API
- Streaming partial image generations
- Retry failed styles while keeping completed images

## Tech stack

- Next.js (App Router)
- Strict TypeScript and ES modules
- Biome for formatting and linting
- Node.js test runner and Playwright
- Tailwind CSS + shadcn/ui primitives
- OpenAI Image API (`/images/edits`)

## How to use

Use Node.js 22.13 or newer and npm. Run `nvm use` in the checkout to select Node.js 24, the version used in CI.

1. Clone the repository

2. Copy `.env.example` to `.env.local`

```bash
cp .env.example .env.local
```

3. Add your OpenAI API key

```bash
OPENAI_API_KEY=""
```

Optionally, you can set your OpenAI API key as an environment variable.
Read our [quickstart](https://developers.openai.com/api/docs/quickstart) to learn more.

4. Install dependencies

```bash
npm ci
```

5. Start the dev server.

```bash
npm run dev
```

The app should now be running at [http://localhost:3000](http://localhost:3000).

Keep the API key on the server. The demo checks browser origins but has no user authentication or per-user spending limits. Add access and rate controls before exposing it publicly. For a reverse proxy, set `NEXT_PUBLIC_APP_URL` to the browser-facing origin. If you set `OPENAI_BASE_URL`, use the final trusted API endpoint because edit requests reject redirects.

## Checks and tests

[GitHub Actions](./.github/workflows/ci.yml) runs the following checks on pull requests, merge queue entries, and pushes to `main`. You can run them locally after `npm ci`. The tests simulate image generation and need no OpenAI API key.

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install --only-shell chromium firefox webkit
npm run test:e2e
```

Run `npm run format` to apply Biome's formatting fixes. The type check generates Next.js route types before running TypeScript. Playwright starts the production build on `127.0.0.1:3100`, so rebuild after changing the app. On Linux, add `--with-deps` to the Playwright install command if the browsers need system libraries.

The browser suite runs in Chromium, Firefox and WebKit. Use `npm run test:e2e -- --project=firefox` to run just Firefox. Firefox can save WebP files through its internal viewer without emitting a Playwright download event. The Firefox test profile excludes WebP from that viewer so the tests can check the downloaded filename and bytes. This setting only applies to the temporary test profile.

## Demo flow

1. Start the camera or upload a PNG, JPEG or WebP portrait. The encoded image URL must fit the Image API limit of 20,971,520 characters, so the source file must be just under 15 MiB.
2. Choose a model, set complexity if using GPT Image 2.6 (defaults to high), then select up to 4 styles from the style panel.
3. Click `Generate Styles`.
4. Open a preview as soon as the first draft appears. The preview updates as the image is generated.
5. Download the final image or retry only the styles that failed.
6. Click `Create another set` to restart the flow.

Each style starts a separate billable edit. The photo passes to the results page in memory and stays available for retries while that page is open. The server sends `store: false` to opt out of [saved edits](https://developers.openai.com/api/reference/resources/images/methods/edit). Other API data retention policies still apply. Download your results before leaving. Reloading or reopening the page clears the session and will not start another edit.

When you select several styles, the first edit starts immediately. The rest start on the first preview, final image, or style-specific failure. If the first edit is still pending after five seconds, the other edits start too. When an HTTP error arrives before that deadline, the app allows up to one second to read its details. An early credential, model, or regional access denial stops the queued edits. A later denial can still affect requests that have already started.

[GPT Image 2 is scheduled to retire on February 10, 2027](https://developers.openai.com/api/docs/deprecations#2026-11-10-gpt-image-2). Select GPT Image 2.6 Sunburst or Flare to migrate.

## Customization

- Edit style labels/descriptions/prompts in `lib/photobooth-styles.ts`.
- Edit model options and the default in `lib/image-models.ts`.
- Change default selected styles and limits in `lib/constants.ts`.
- Adjust generation size/quality defaults in `lib/constants.ts`.
- Tune layout and component styling in `components/photobooth/*`.

## Project structure

- `app/page.tsx`: home flow composition (capture + style selection).
- `app/results/page.tsx`: results flow composition (grid + modal).
- `app/api/photobooth/route.ts`: streaming image generation route.
- `lib/api-request.ts`: origin and content-type checks for the API route.
- `components/photobooth/*`: reusable photobooth UI components.
- `hooks/use-photobooth-capture.ts`: capture/upload/drag logic.
- `hooks/use-photobooth-results.ts`: session + streaming results state.
- `lib/constants.ts`: centralized app constants.
- `lib/photobooth-styles.ts`: style catalog and prompts.
- `lib/sse.ts` reads and formats server-sent events for both the browser and the API route.
- `lib/image-edit-error.ts` maps provider errors to safe messages and codes.
- `services/imagegen-api.ts`: client-side streaming API integration.
- `tests/*.test.ts` covers API requests, streaming, cancellation, and input validation.
- `tests/e2e/`: Chromium and HTTP tests against the production server.

## Contributing

You are welcome to open an issue or submit a pull request if you notice any bugs or have any suggestions for improvements.
However, we are not committing to accepting any changes at this time and will only periodically review and merge changes if they are deemed to be valuable.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for more details.
You are free to use, modify, and distribute this project for any purpose, including commercial purposes.

Third-party notices, including Geist font attribution, are listed in
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
