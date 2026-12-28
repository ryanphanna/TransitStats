// Offers to share the map once an import has finished. The offer itself (share-prompt.js) is only
// loaded then.
export function sharingAfterImport(user, options) {
    let prompt = null;
    let screen = null;
    return async name => {
        screen = name;
        if (name !== 'done') {
            prompt?.hide();
            return;
        }
        const container = document.getElementById('import-share');
        if (!container) return;
        try {
            const { createSharePrompt } = await import('./share-prompt.js');
            prompt ??= createSharePrompt({
                container,
                user,
                afterDismiss: () => document.querySelector('#presto-import-group .presto-actions a')?.focus(),
                ...options,
            });
            if (screen === 'done') await prompt.offer();
        } catch (error) {
            console.warn('Sharing offer skipped:', error.message); // the import itself is done
        }
    };
}
