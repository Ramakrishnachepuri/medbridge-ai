// Firefox launch preferences shared by every Playwright config.
// browser.formfill.enable=false: Firefox's form history (satchel) is profile-wide, so in a worker that
// reuses one browser an email typed in an earlier sign-in is offered back by a parent-process
// autocomplete popup as soon as the next sign-in's email is filled. That popup is browser chrome, not
// the page under test; on Linux an open or opening popup can take the next mousedown as its "close"
// click, so the page never receives the click (B7, m7/B7-RCA-M7.md). Playwright's own Firefox profile
// already turns off form autofill and saved-login autofill; this turns off form history too.
export const firefoxPrefs = { "browser.formfill.enable": false } as const;
