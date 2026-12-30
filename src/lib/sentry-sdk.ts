// The only parts of @sentry/browser we use. src/lib/monitoring.ts imports this file on demand, so the
// bundler keeps just these (a dynamic import of "@sentry/browser" itself pulls in replay, feedback
// and tracing: about 430 KB that every TV would cache).
export { breadcrumbsIntegration, captureException, init, makeBrowserOfflineTransport, makeFetchTransport, setTag, setTags } from "@sentry/browser";
