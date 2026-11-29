// Settings → Plan (admin-only tab): the plan this account gets.

export function planPaneMarkup() {
    return `
                    <div class="settings-panel-pane" data-settings-pane="plan">
                        <div class="settings-group">
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Plan</span>
                                    <span id="settings-plan" class="settings-main-label settings-account-value text-xs">—</span>
                                </div>
                            </div>
                        </div>
                    </div>`;
}

// Admins already get every premium perk (see hasPremiumAccess on the
// backend), so the plan shown here reflects what the account actually
// gets, not just the raw isPremium flag.
export function syncPlan({ isAdmin, profile }) {
    const planEl = document.getElementById('settings-plan');
    if (planEl) planEl.textContent = isAdmin ? 'Admin' : (profile.data?.isPremium ? 'Premium' : 'Free');
}
