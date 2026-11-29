// Fills every settings control from the loaded profile. Profile.syncUI()
// calls this after each load or save; on pages without the settings panel the
// lookups find nothing, but the theme and map-stop mode still apply.
import { syncAccountRows } from './account.js';
import { syncProfileBasics, syncProfileLinks } from './profile-tab.js';
import { syncPreferences } from './preferences.js';

export function syncSettingsUI(profile, email) {
    syncAccountRows(profile, email);
    syncProfileBasics(profile);
    window.TransitTheme?.apply();
    syncPreferences(profile);
    syncProfileLinks(profile);
}
