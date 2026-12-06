/**
 * In-memory Super Admin Vault session store.
 * Intentionally kept strictly in JS memory (never localStorage or sessionStorage)
 * so closing/refreshing the tab or signing out clears Vault access cleanly.
 */

interface VaultState {
  token: string;
  expiresAt: string | null;
}

let state: VaultState = {
  token: '',
  expiresAt: null,
};

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber failure
    }
  }
}

export function getSuperAdminVaultToken(): string {
  if (!state.token) return '';
  if (state.expiresAt && new Date(state.expiresAt).getTime() <= Date.now()) {
    state = { token: '', expiresAt: null };
    notifyListeners();
    return '';
  }
  return state.token;
}

export function getSuperAdminVaultState(): VaultState {
  getSuperAdminVaultToken();
  return state;
}

export function setSuperAdminVaultToken(token: string, expiresAt?: string | null): void {
  state = {
    token: token || '',
    expiresAt: expiresAt || null,
  };
  notifyListeners();
}

export function clearSuperAdminVaultToken(): void {
  if (!state.token && !state.expiresAt) return;
  state = { token: '', expiresAt: null };
  notifyListeners();
}

export function subscribeSuperAdminVault(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
