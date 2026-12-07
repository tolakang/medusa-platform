// A request for a file, not a page (TASKS F-243). The sign-in gate in
// middleware.ts used to skip any path with a dot in it, so
// `/kh/products/a.b` was served to a guest without the gate. Only these
// extensions are files.
const FILE_EXTENSIONS =
  /\.(?:ico|png|jpe?g|gif|webp|avif|svg|txt|xml|json|webmanifest|js|mjs|css|map|woff2?|ttf|otf|pdf)$/i

export const isStaticFilePath = (pathname: string): boolean =>
  FILE_EXTENSIONS.test(pathname)
