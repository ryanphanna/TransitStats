// The Log out button, shared by the header and Settings → Account.
import { Auth } from '../auth.js';
import { UI } from '../ui-utils.js';
import { armTwoTap } from '../settings/delete-account-flow.js';

export function setupLogoutButton(button) {
    if (!button) return;
    armTwoTap(button, {
        label: 'Log out',
        onConfirm: async () => {
            // Sign-out can take a few seconds, so say so straight away.
            button.disabled = true;
            button.textContent = 'Logging out…';
            try {
                await Auth.signOut();
                window.location.href = '/';
            } catch (error) {
                console.error('Sign-out failed:', error);
                button.disabled = false;
                button.textContent = 'Log out';
                UI.showNotification('Could not log out. Please try again.');
            }
        },
    });
}
