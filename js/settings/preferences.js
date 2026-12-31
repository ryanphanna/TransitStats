// Settings → Preferences: the Map stops (Boarding / Exiting) choice.
import { getMapStopMode } from '../profile/fields.js';

const MAP_STOP_MODE_KEY = 'transitstats-map-stop-mode';

export function preferencesPaneMarkup() {
    return `
                    <div class="settings-panel-pane" data-settings-pane="preferences">
                        <div class="settings-group">
                            <div class="settings-row settings-row-stacked">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Map stops</span>
                                    <span class="settings-sub-label">Choose boarding or exiting stops</span>
                                </div>
                                <div id="settings-map-stop-mode" class="settings-tile-group" role="group" aria-label="Map stops">
                                    <button type="button" class="settings-tile active" data-map-stop-mode="boarding" aria-pressed="true">Boarding</button>
                                    <button type="button" class="settings-tile" data-map-stop-mode="exiting" aria-pressed="false">Exiting</button>
                                </div>
                            </div>
                        </div>
                    </div>`;
}

// Marks the matching Boarding/Exiting button active in the Map stops toggle.
export function setMapStopToggle(group, mode) {
    group?.querySelectorAll('[data-map-stop-mode]').forEach(button => {
        const on = button.dataset.mapStopMode === mode;
        button.classList.toggle('active', on);
        button.setAttribute('aria-pressed', String(on));
    });
}

function announceMapStopMode(mode) {
    localStorage.setItem(MAP_STOP_MODE_KEY, mode);
    window.dispatchEvent(new CustomEvent('ts:map-stop-mode', { detail: mode }));
}

export function syncPreferences(profile) {
    const mapStopModeEl = document.getElementById('settings-map-stop-mode');
    // Announced with or without the toggle: the settings panel is only built
    // once opened, and the dashboard map has to follow the saved choice before then.
    const mode = getMapStopMode(profile.data || {}, localStorage.getItem(MAP_STOP_MODE_KEY));
    setMapStopToggle(mapStopModeEl, mode);
    announceMapStopMode(mode);
}

export function setupPreferences(profile) {
    const mapStopToggle = document.getElementById('settings-map-stop-mode');
    mapStopToggle?.addEventListener('click', event => {
        const button = event.target.closest('[data-map-stop-mode]');
        if (!button) return;
        const mode = button.dataset.mapStopMode === 'exiting' ? 'exiting' : 'boarding';
        setMapStopToggle(mapStopToggle, mode);
        announceMapStopMode(mode);
        profile.updateSetting('mapStopMode', mode);
    });
}
