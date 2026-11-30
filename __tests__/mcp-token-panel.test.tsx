// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import messages from '@/messages/en.json';
import type { TokenMetadata } from '@/lib/mcp/contracts';

const actions = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn(), revoke: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock('@/lib/actions/mcp-tokens.actions', () => ({ createMcpToken: actions.create, getMcpTokens: actions.list, revokeMcpToken: actions.revoke }));
vi.mock('sonner', () => ({ toast: { error: actions.error, success: actions.success } }));
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: keyof typeof messages.McpTokens, args?: Record<string, unknown>) => {
    let value = messages.McpTokens[key];
    for (const [name, content] of Object.entries(args ?? {})) value = value.replace(`{${name}}`, String(content));
    return value;
} }));
import McpTokenPanel from '@/components/profile/McpTokenPanel';

const token: TokenMetadata = { id: '507f1f77bcf86cd799439011', name: 'Assistant', prefix: 'ost_mcp_prefix…',
    scopes: ['watchlist:read', 'alerts:read'], createdAt: '2026-11-30T00:00:00Z', expiresAt: '2030-01-01T00:00:00Z', revokedAt: null };
const secret = 'ost_mcp_TEST_SECRET_ONLY_ONCE';
beforeEach(() => {
    vi.clearAllMocks();
    actions.create.mockResolvedValue({ success: true, token: secret, metadata: token });
    actions.revoke.mockResolvedValue({ success: true });
    actions.list.mockResolvedValue([token]);
});
afterEach(cleanup);

describe('personal Token panel', () => {
    it('defaults to read-only permissions and 90 days, creates and copies the one-time secret', async () => {
        const user = userEvent.setup();
        render(<McpTokenPanel initialTokens={[]} />);
        expect((screen.getByLabelText('Read watchlists') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Read price alerts') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Create price alerts') as HTMLInputElement).checked).toBe(false);
        expect((screen.getByLabelText('Valid for') as HTMLSelectElement).value).toBe('90');
        await user.type(screen.getByLabelText('Token name'), 'Assistant');
        await user.click(screen.getByRole('button', { name: 'Create token' }));
        expect(actions.create).toHaveBeenCalledWith({ name: 'Assistant', scopes: ['watchlist:read', 'alerts:read'], expiresInDays: 90 });
        expect(await screen.findByText(secret)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Copy token' }));
        expect(await navigator.clipboard.readText()).toBe(secret);
        expect(localStorage.length).toBe(0);
        expect(sessionStorage.length).toBe(0);
    });
    it('only submits write permissions after explicit selection, and refresh loses the secret', async () => {
        const user = userEvent.setup();
        const view = render(<McpTokenPanel initialTokens={[]} />);
        await user.type(screen.getByLabelText('Token name'), 'Assistant');
        await user.click(screen.getByLabelText('Create price alerts'));
        await user.selectOptions(screen.getByLabelText('Valid for'), '30');
        await user.click(screen.getByRole('button', { name: 'Create token' }));
        expect(actions.create).toHaveBeenCalledWith(expect.objectContaining({ scopes: ['watchlist:read', 'alerts:read', 'alerts:create'], expiresInDays: 30 }));
        expect(await screen.findByText(secret)).toBeTruthy();
        view.unmount();
        render(<McpTokenPanel initialTokens={[token]} />);
        expect(screen.queryByText(secret)).toBeNull();
        expect(screen.getByText(token.prefix)).toBeTruthy();
    });
    it('revokes a token and clears the newly displayed secret', async () => {
        const user = userEvent.setup();
        render(<McpTokenPanel initialTokens={[]} />);
        await user.type(screen.getByLabelText('Token name'), 'Assistant');
        await user.click(screen.getByRole('button', { name: 'Create token' }));
        await screen.findByText(secret);
        await user.click(screen.getByRole('button', { name: 'Revoke' }));
        expect(actions.revoke).toHaveBeenCalledWith(token.id);
        expect(await screen.findByText('Revoked')).toBeTruthy();
        expect(screen.queryByText(secret)).toBeNull();
    });
    it('shows creation, clipboard, revocation and list failures without claiming success', async () => {
        const user = userEvent.setup();
        actions.create.mockResolvedValueOnce({ success: false, error: 'INVALID_ARGUMENT' });
        render(<McpTokenPanel initialTokens={null} />);
        expect(screen.getByRole('alert').textContent).toContain('Could not load your tokens');
        actions.list.mockRejectedValueOnce(new Error('offline'));
        await user.click(screen.getByRole('button', { name: 'Retry' }));
        expect(actions.error).toHaveBeenCalledWith(messages.McpTokens.loadFailed);
        await user.type(screen.getByLabelText('Token name'), 'Assistant');
        await user.click(screen.getByRole('button', { name: 'Create token' }));
        expect(actions.error).toHaveBeenCalledWith(messages.McpTokens.invalidInput);
        expect(screen.queryByText(secret)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Create token' }));
        await screen.findByText(secret);
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
        await user.click(screen.getByRole('button', { name: 'Copy token' }));
        expect(actions.error).toHaveBeenCalledWith(messages.McpTokens.copyFailed);
        actions.revoke.mockResolvedValueOnce({ success: false });
        await user.click(screen.getByRole('button', { name: 'Revoke' }));
        await waitFor(() => expect(actions.error).toHaveBeenCalledWith(messages.McpTokens.revokeFailed));
        expect(screen.queryByText('Revoked')).toBeNull();
    });
    it('renders narrow/RTL-friendly wrapping and keeps only the token value left-to-right', () => {
        const { container } = render(<div dir="rtl" style={{ width: 320 }}><McpTokenPanel initialTokens={[{ ...token, name: 'اسم طويل جدًا' }]} /></div>);
        expect(container.querySelector('[dir="rtl"]')).toBeTruthy();
        expect(screen.getByText(token.prefix).getAttribute('dir')).toBe('ltr');
        expect(screen.getByText('اسم طويل جدًا').className).toContain('break-words');
    });
});
