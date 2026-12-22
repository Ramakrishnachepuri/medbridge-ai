// M12: the MedBridge home page that every sign-in screen leads back to. The production root is the landing page
// (__ROOT_LANDING__); in the review build the root is the sign-in page itself, so home is the landing page there
// (welcome.html). A fixed address, never from the URL.
export const HOME_HREF: string = __ROOT_LANDING__ ? "/" : "/welcome.html";
