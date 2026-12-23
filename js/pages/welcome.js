import '../shared/error-report.js';
import { requireAuth } from '../shared/auth-guard.js';
import { refreshIcons } from '../shared/icons.js';

refreshIcons();
void requireAuth({ returnToPage: true });
