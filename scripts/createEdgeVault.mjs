// Run with node scripts/createEdgeVault.mjs. Only the encrypted demo is written.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { runCryptoInWorker } from "../electron/cryptoWorker.ts";
import { DEMO_PASSWORD } from "../src/lib/openInBitwarden.ts";

const items = [];
const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const recent = "2025-06-01T12:00:00Z";
const older = "2025-02-01T12:00:00Z";
const created = "2025-01-01T12:00:00Z";
const url = (host, match = 0) => ({ uri: "https://" + host, match });
const field = (name, value, type = 0) => ({ name, value, type, linkedId: null });
const totp = "JBSWY3DPEHPK3PXP";
const alternate = "MZXW6YTBOI======";
const passkey = (device, rpId = "example.com") => ({
  credentialId: "demo-" + device, keyValue: "synthetic-" + device, rpId, keyType: "public-key",
  keyAlgorithm: "ECDSA", keyCurve: "P-256", counter: "0", discoverable: "true", creationDate: created,
});

function add(name, credentials = {}, properties = {}) {
  const service = name.split(" ")[0].toLowerCase();
  items.push({
    name, type: 1, id: id(items.length + 1), creationDate: created,
    revisionDate: name.endsWith(" main") ? recent : older,
    login: {
      username: service + "@example.com", password: "synthetic-" + service,
      uris: [url(service + ".example.com/login")], ...credentials,
    },
    ...properties,
  });
}

// 1–10. A safe join, a mixed key review and shared or invalid TOTP.
add("Atlas main");
add("Atlas spare", { uris: [url("atlas.example.com/account")] });
const plan = field("Plan", "Family");
add("Beacon main", { totp }, { fields: [plan] });
add("Beacon phone", { totp, fido2Credentials: [passkey("phone")] }, {
  fields: [plan, field("Recovery code", "demo-phone", 1)], notes: "Phone recovery instructions.",
});
add("Beacon laptop", { totp: alternate, fido2Credentials: [passkey("phone"), passkey("laptop")] });
add("Canyon main");
add("Canyon phone", { totp });
add("Canyon tablet", { totp });
add("Delta main");
add("Delta invalid TOTP", { totp: "   " });

// 11–20. Usable, incomplete, mismatched and shared passkeys.
add("Echo main");
add("Echo tablet", { fido2Credentials: [passkey("tablet")] });
add("Echo incomplete", { fido2Credentials: [{ credentialId: "incomplete", rpId: "example.com" }] });
add("Fable main");
add("Fable wrong site", { fido2Credentials: [passkey("other-site", "example.org")] });
add("Grove main");
add("Grove wrong user", { fido2Credentials: [{ ...passkey("work"), userName: "other@example.com" }] });
add("Haven main", { fido2Credentials: [passkey("desk")] });
add("Haven same key", { fido2Credentials: [passkey("desk")] });
add("Haven new counter", { fido2Credentials: [{ ...passkey("desk"), counter: "1" }] });

// 21–30. All four field types, collisions, shared notes and size limits.
add("Indigo main", {}, { fields: [plan] });
add("Indigo matching", {}, { fields: [plan, field("Paperless", "true", 2)] });
add("Indigo conflict", {}, { fields: [field(" PLAN ", "Individual")] });
add("Indigo unnamed", {}, { fields: [field("", "demo")] });
add("Indigo linked", {}, { fields: [{ name: "Account", type: 3, linkedId: 100, value: null }] });
add("Juniper main", {}, { notes: "Membership", fields: [field("Region", "North")] });
add("Juniper import", {}, { notes: "Membership", fields: [field("PIN", "demo-pin", 1)] });
add("Juniper old phone", {}, { notes: "Previous device", fields: [field("PIN", "old-pin", 1)] });
add("Kyoto main", {}, { notes: "a".repeat(3700) });
add("Kyoto long notes", {}, { notes: "b".repeat(3700) });

// 31–40. Additional data, access boundaries and attachments.
add("Ledger main");
add("Ledger team", { totp }, { organizationId: id(501), collectionIds: [id(502)] });
add("Meridian main", {}, { reprompt: 0 });
add("Meridian locked", { fido2Credentials: [passkey("locked")] }, { reprompt: 1 });
add("Nimbus main");
add("Nimbus attachment", {}, { attachments: [{ id: id(503), fileName: "sample.txt", size: "24" }] });
add("Orchid main");
add("Orchid metadata", { syntheticMetadata: { device: "desktop" } });
add("Parcel main");
add("Parcel HTTP auth", { httpAuthenticationEnabled: true });

// 41–50. Password comparison and date precision.
add("Quartz main");
add("Quartz history", {}, { passwordHistory: [{ password: "synthetic-history", lastUsedDate: older }] });
add("River main");
add("River previous", { password: "synthetic-previous" });
add("Signal main");
add("Signal passwordless", { password: null, fido2Credentials: [passkey("passwordless")] });
add("Timber main");
add("Timber newer", {}, { revisionDate: "2025-06-01T12:00:00.0000001Z" });
add("Timber same instant", {}, { revisionDate: "2025-06-01T14:00:00+02:00" });
add("Timber unknown date", {}, { revisionDate: null });

// 51–60. Changes between detection modes, a domain bridge and private suffixes.
add("Umbra main");
add("Umbra portal", { uris: [url("portal.umbra.example.com")] });
add("Umbra alternate", { uris: [url("umbra.example.net")] });
add("Violet main");
add("Violet alias", { uris: [url("violet.example.org")] });
add("Willow red", { uris: [url("red.com")] });
add("Willow bridge", { uris: [url("red.com"), url("blue.net")] });
add("Willow blue", { uris: [url("blue.net")] });
add("Xenon first tenant", { uris: [url("citrus.github.io")] });
add("Xenon second tenant", { uris: [url("apple.github.io")] });

// 61–70. Match rules, including records that should not establish a literal site.
add("Yarrow main");
add("Yarrow prefix", { uris: [url("yarrow.example.com/account/", 2)] });
add("Yarrow host", { uris: [url("yarrow.example.com", 1)] });
add("Yarrow default", { uris: [url("yarrow.example.com/home", null)] });
add("Yarrow exact", { uris: [url("yarrow.example.com/sign-in", 3)] });
add("Zenith main");
add("Zenith never", { uris: [url("zenith.example.com/excluded", 5)] });
add("Zenith pattern", { uris: [url("zenith.example.com/.*", 4)] });
add("Zenith unknown rule", { uris: [url("zenith.example.com/app", 9)] });
add("Zenith conflict", { uris: [url("zenith.example.com/login", 3)] });

// 71–80. Manual selection candidates without usable web or username evidence.
for (const label of ["phone", "tablet"]) {
  add("Alder " + label, { uris: [{ uri: "androidapp://com.example.alder" }] });
  add("Birch " + label, { uris: [] });
  add("Cedar " + label, { uris: [url("192.0.2.10:8443")] });
}
add("Daisy missing", { username: null });
add("Daisy spaces", { username: " " });
add("Elm main");
add("Elm capitalization", { username: "Elm@example.com" });

// 81–90. Identical names, Unicode, aliases, unsupported hosts and masked URLs.
add("Fern copy");
add("Fern copy");
add("Ginkgo 東京", { uris: [url("bücher.de")] });
add("Ginkgo encoded", { uris: [url("xn--bcher-kva.de")] });
add("Hazel main");
add("Hazel alias", { username: "hazel+work@example.com" });
add("Iris local", { uris: [url("localhost")] });
add("Iris fallback", { uris: [{ uri: "http://localhost:8080" }] });
add("Jade main");
add("Jade embedded credentials", { uris: [url("jade.example.com"), url("demo:synthetic@jade.example.com")] });

// 91–100. Two exact pairs, a fuzzy chain and boundary cases.
for (const host of ["vaultalpha.com", "www.vaultalpha.com", "vaultbeta.net", "app.vaultbeta.net"]) {
  add("Kite " + host, { uris: [url(host)] });
}
for (const host of ["north.com", "north-south.net", "south.org"]) add("Lake " + host, { uris: [url(host)] });
add("Moss first", { uris: [url("acme.com")] });
add("Moss second", { uris: [url("acme.net")] });
add("Nectar standalone", {}, { favorite: true });

// 101–110. Repeated or missing IDs, URL metadata, folder and favorite differences.
add("Opal main");
add("Opal duplicate ID", {}, { id: id(101) });
add("Peony main");
add("Peony missing ID", {}, { id: null });
add("Quill main");
add("Quill metadata", { uris: [{ ...url("quill.example.com/login"), syntheticHint: "extra" }] });
add("Reed main", {}, { favorite: true });
add("Reed folder", {}, { folderId: id(504) });
add("Spruce main");
add("Spruce repeated URL", { uris: [url("spruce.example.com"), url("spruce.example.com")] });

// 111–120. Excluded originals and non-login records.
add("Atlas archived", {}, { archivedDate: recent });
add("Beacon archived", { totp }, { archivedDate: older });
add("Indigo archived", {}, { archivedDate: recent, fields: [plan] });
add("Atlas trash", {}, { deletedDate: recent });
add("Beacon trash", { fido2Credentials: [passkey("retired")] }, { deletedDate: older });
add("Delta archived then trashed", {}, { archivedDate: older, deletedDate: recent });
items.push(
  { type: 2, name: "Packing list", id: id(117), secureNote: { type: 0 }, notes: "Sample travel supplies." },
  { type: 3, name: "Demo card", id: id(118), card: { cardholderName: "Alex Example", number: "0000000000000000" } },
  { type: 4, name: "Demo identity", id: id(119), identity: { firstName: "Alex", lastName: "Example" } },
  { type: 5, name: "Demo SSH key", id: id(120), sshKey: { privateKey: "synthetic", publicKey: "synthetic" } },
);

assert.equal(items.length, 120);
const vault = { items, folders: [{ id: id(504), name: "Personal" }], collections: [{ id: id(502), name: "Team" }] };
const result = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify(vault), password: DEMO_PASSWORD });
assert.ok(result.ok, "Unable to encrypt the synthetic vault");
await writeFile(new URL("../src/lib/vault/demo-edge-cases.json", import.meta.url), result.value);
