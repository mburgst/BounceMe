# Hosting BounceMe on your own web server

## GitHub Pages

[The public site](https://mburgst.github.io/BounceMe/) uses GitHub Actions as its Pages source. The [workflow](../.github/workflows/verify.yml) deploys the tested `dist/` directory after all jobs pass on `main`. Pull requests run checks without publishing. To redeploy the current revision, run **Verify and publish** manually on `main` in the Actions tab.

For a separate repository, enable **Settings → Pages → Build and deployment → GitHub Actions** and update the public links. Relative asset paths work with a different project name.

## Self-hosting

1. Download `BounceMe-Web-<version>.zip` from [GitHub Releases](https://github.com/mburgst/BounceMe/releases/latest) and extract it. The website ZIP contains `index.html` at its root.
2. Upload `index.html`, `assets/`, `bounce.ico`, `licenses/` and the attribution notices to your chosen web directory, such as `bounceme/`.
3. Open that directory's URL over HTTPS, for example `https://example.org/bounceme/`.

The files can be hosted at the domain root or in a subdirectory. Vite is configured with `base: './'`. There are no server-side routes, API endpoints or required rewrite rules.

Node.js is not needed for deployment. Node.js and `npm ci` are only needed to build from the TypeScript and Svelte source. `npm run build` generates the finished website in `dist/`.

## Server configuration

- Serve JavaScript files with a JavaScript MIME type, usually `text/javascript` or `application/javascript`.
- Serve CSS as `text/css`.
- The browser loads the calculation code from `assets/` as a module worker. If your server already uses a restrictive Content Security Policy, it must allow `worker-src 'self'`. No external workers are loaded.
- Special WebAssembly MIME types and COOP/COEP headers are not required.
- Ensure browsers revalidate `index.html` promptly after a new release. Generated JavaScript and CSS filenames contain content hashes and can be cached for a long time.
- Upload all files from the same build together. When updating, retain older hashed assets until existing browser tabs no longer depend on them.

## Browser features

Calculations and exports happen locally in the browser. No table content is sent to a server. Normal network requests only load the static application files.

Copy uses the Clipboard API and requires HTTPS or `localhost`, as well as the corresponding browser permission. If the browser denies access, the file download remains available. Downloads use a local Blob; the file is not uploaded to a server first.

The application uses JavaScript modules, Web Workers, Canvas 2D, ResizeObserver and modern browser APIs. Current desktop and mobile browsers are the intended targets. A platform has only been verified end to end for a particular release when the verification report explicitly records that test.

The interface and documentation are in English. Numeric inputs use a decimal point and no thousands separators.

## Open locally

Opening `index.html` directly is not supported because of browser rules for module workers. Use a local web server, for example:

```bash
python -m http.server 8080 --directory /path/to/dist
```

Then open `http://localhost:8080/`. For source changes, `npm run dev` is more convenient.
