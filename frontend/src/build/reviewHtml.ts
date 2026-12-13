// Review build only (vite.config.ts reviewSignInRoot): the site root becomes the common sign-in page,
// and two static pages forward the admin aliases to admin.html. Pure string helpers so vitest can check them.
export const ADMIN_ALIASES = [
  { file: "clinic-admin.html", target: "/admin.html#clinic", title: "Clinic admin" },
  { file: "platform-admin.html", target: "/admin.html#platform", title: "Platform admin" },
];
export function reviewIndexHtml(html: string): string {
  const out = html
    .replace('src="/src/main.tsx"', 'src="/src/saas/signin-entry.tsx"')
    .replace(/<title>[^<]*<\/title>/, "<title>MedBridge review: Sign in</title>")
    .replace(/<meta name="description"[^>]*\/>/, '<meta name="robots" content="noindex, nofollow" />');
  if (!out.includes("/src/saas/signin-entry.tsx") || !out.includes('name="robots"')) throw new Error("review index.html: sign-in entry or noindex not applied");
  return out;
}
export function adminAliasHtml(target: string, title: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="refresh" content="0; url=${target}" />
    <title>MedBridge review: ${title}</title>
  </head>
  <body>
    <p><a href="${target}">Open the Admin and Clinic workspace</a></p>
  </body>
</html>
`;
}
