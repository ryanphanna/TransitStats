// Opening an emailed sign-in link, for the two pages that can finish one (index.html, import.html).
// Their head script keeps the link in window.signInLink, cleans the address and shows the loading screen.
const root = document.documentElement;

export function takeSignInLink() {
    const url = window.signInLink || window.location.href;
    delete window.signInLink;
    return url;
}

export const showLinkScreen = () => root.classList.add('link-pending');
export const hideLinkScreen = () => root.classList.remove('link-pending');

/** What to say when a link didn't work, and whether the same link is worth another try. */
export function linkProblem(error) {
    if (error.code === 'auth/invalid-email') {
        return { message: "That isn't the email this link was sent to.", canRetry: true };
    }
    if (error.code === 'auth/network-request-failed') {
        return { message: 'Could not reach TransitStats. Please check your connection and try again.', canRetry: true };
    }
    return { message: 'That link has expired or was already used. Send yourself a new one.', canRetry: false };
}
