/** Shows the header's Profile link while the rider's page is open to others. Only the dashboard's header has one. */
export function syncHeaderProfileLink(profile) {
    const link = document.getElementById('header-profile-link');
    if (!link) return;
    const username = profile.data?.isPublic ? profile.data.username : '';
    if (username) link.href = `/user/${encodeURIComponent(username)}`;
    link.classList.toggle('hidden', !username);
}
