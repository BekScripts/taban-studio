// Stands in for the `server-only` package under Vitest. The real package
// throws unless imported under React's "react-server" condition, which only
// Next.js's server build applies; tests run plain Node.
export {};
