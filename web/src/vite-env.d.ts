/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LAB_EDITION?: string
  readonly VITE_LAB_CLIENT?: string
  readonly VITE_SENTRY_DSN?: string
  readonly VITE_SENTRY_ENVIRONMENT?: string
}
