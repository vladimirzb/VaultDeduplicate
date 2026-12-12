import type { DecryptedVault, VaultUri } from "@/lib/openInBitwarden";

export function createDemoVault(): DecryptedVault {
  const login = (id: number, name: string, uri: string, additionalUris: VaultUri[] = []) => ({
    id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    name,
    type: 1,
    revisionDate: "2025-01-01T00:00:00Z",
    notes: "Synthetic vault entry. The URLs are reserved example domains.",
    login: {
      username: "demo@example.com",
      password: "synthetic-demo-password",
      uris: [{ uri, match: 0 }, ...additionalUris],
    },
  });

  const protectedLogin = login(4, "Demo protected login", "https://secure.example.com");

  return {
    encrypted: false,
    folders: [],
    items: [
      {
        ...login(1, "Demo main login", "https://example.com/sign-in"),
        revisionDate: "2025-02-01T00:00:00Z",
      },
      login(2, "Demo same-domain login", "https://account.example.com"),
      login(3, "Demo similar-domain login", "https://example.net", [
        { uri: "https://example.org/account", match: 3 },
      ]),
      {
        ...protectedLogin,
        login: { ...protectedLogin.login, totp: "ABCD2345ABCD2345ABCD2345ABCD2345" },
        syntheticMetadata: { preserve: true },
      },
      {
        id: "00000000-0000-4000-8000-000000000005",
        name: "Demo secure note",
        type: 2,
        notes: "This item is carried through unchanged.",
        secureNote: { type: 0 },
      },
    ],
  };
}
