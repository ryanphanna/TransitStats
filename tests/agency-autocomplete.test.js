// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createAgencyAutocomplete } from '../js/agency-autocomplete.js';

describe('agency autocomplete', () => {
    it('matches Toronto while preserving TTC as the stored value', () => {
        const input = document.createElement('input');
        document.body.appendChild(input);
        const autocomplete = createAgencyAutocomplete({
            input,
            options: [{ value: 'TTC', label: 'Toronto Transit Commission' }],
        });

        input.value = 'Toronto';
        input.dispatchEvent(new Event('input'));

        expect(document.querySelector('.agency-autocomplete-option strong')?.textContent)
            .toBe('Toronto Transit Commission');

        autocomplete.setValue('TTC');
        expect(input.value).toBe('Toronto Transit Commission');
        expect(autocomplete.getValue()).toBe('TTC');
    });

    it('rejects arbitrary values when custom agencies are disabled', () => {
        const input = document.createElement('input');
        const onCommit = vi.fn();
        const onInvalid = vi.fn();
        document.body.appendChild(input);
        const autocomplete = createAgencyAutocomplete({
            input,
            options: [{ value: 'TTC', label: 'Toronto Transit Commission' }],
            allowCustom: false,
            onCommit,
            onInvalid,
        });

        input.value = 'bu';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

        expect(onCommit).not.toHaveBeenCalled();
        expect(onInvalid).toHaveBeenCalledOnce();
        expect(autocomplete.getValue()).toBe('');
        expect(input.getAttribute('aria-invalid')).toBe('true');
    });

    describe('ordering', () => {
        const setup = options => {
            const wrap = document.createElement('div');
            wrap.className = 'agency-autocomplete';
            const input = document.createElement('input');
            wrap.appendChild(input);
            document.body.appendChild(wrap);
            const autocomplete = createAgencyAutocomplete({ input, options });
            const shown = () => [...input.parentElement.querySelectorAll('.agency-autocomplete-option strong')]
                .map(el => el.textContent);
            return { input, autocomplete, shown };
        };
        const type = (input, text) => {
            input.value = text;
            input.dispatchEvent(new Event('input'));
        };

        it('lists ridden agencies first, most trips first', () => {
            const { input, shown } = setup([
                { value: 'Alpha', label: 'Alpha', count: 0 },
                { value: 'Bravo', label: 'Bravo', count: 2 },
                { value: 'Charlie', label: 'Charlie', count: 9 },
            ]);
            input.dispatchEvent(new Event('focus'));
            expect(shown()).toEqual(['Charlie', 'Bravo', 'Alpha']);
            document.body.innerHTML = '';
        });

        it('falls back to A-Z for ties and unridden agencies', () => {
            const { input, shown } = setup([
                { value: 'Zed', label: 'Zed', count: 0 },
                { value: 'Mike', label: 'Mike', count: 3 },
                { value: 'Echo', label: 'Echo', count: 3 },
                { value: 'Able', label: 'Able' },
            ]);
            input.dispatchEvent(new Event('focus'));
            expect(shown()).toEqual(['Echo', 'Mike', 'Able', 'Zed']);
            document.body.innerHTML = '';
        });

        it('keeps the same order when typing filters the list', () => {
            const { input, shown } = setup([
                { value: 'Metro A', label: 'Metro A', count: 0 },
                { value: 'Metro B', label: 'Metro B', count: 5 },
                { value: 'Metro C', label: 'Metro C', count: 1 },
                { value: 'Other', label: 'Other', count: 50 },
            ]);
            type(input, 'metro');
            expect(shown()).toEqual(['Metro B', 'Metro C', 'Metro A']);
            document.body.innerHTML = '';
        });
    });
});
