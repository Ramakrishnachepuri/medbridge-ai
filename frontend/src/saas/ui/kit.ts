// M9 WP-O: the design-system kit for the SaaS pages. Everything that needs no app state is the v1.1.1
// kit itself (src/app/ui/kit.tsx, re-exported unchanged). Field is the only part the SaaS pages use that
// reads the v1 AppProvider (for "(optional)"); here it reads the SaaS strings provider instead, with the
// same markup, ids and classes as the v1 Field (strings.test.ts renders both and compares them).

export { btn, btnDanger, btnPrimary, btnQuiet, btnSecondary, fmtDate, inputCls, Notice, PageTitle, Spinner } from "../../app/ui/kit";
export { Field } from "./Field";
